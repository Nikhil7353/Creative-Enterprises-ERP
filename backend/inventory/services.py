from decimal import Decimal
from django.db import transaction
from django.db.models import F, Sum
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from core.models import Notification, ROLE_PURCHASE, ROLE_STORES
from core.services import log_audit, notify_role
from masters.models import Item, StoreLocation
from production.models import WorkOrder
from sales.models import BOM, SalesOrder
from .models import MaterialAlert, StockBalance, StockMovement, StockReservation


def _get_wip_location() -> StoreLocation:
    loc = StoreLocation.objects.filter(location_type=StoreLocation.TYPE_FLOOR).first()
    if loc:
        return loc
    return StoreLocation.objects.create(
        code="LOC-WIP",
        name="Shop Floor WIP",
        location_type=StoreLocation.TYPE_FLOOR,
    )


def get_stores_stock_summary(item: Item, for_sales_order: SalesOrder | None = None) -> dict:
    """
    Compute exact stores on-hand, reservations for this order, reservations for other orders,
    unreserved stock, and available stock for the given order (excluding stock committed elsewhere).
    """
    stores_on_hand = (
        StockBalance.objects.filter(
            item=item,
            store_location__location_type=StoreLocation.TYPE_STORES,
        ).aggregate(s=Sum("quantity_on_hand"))["s"]
        or Decimal("0.000")
    )

    active_reservations = StockReservation.objects.filter(
        item=item,
        status=StockReservation.STATUS_ACTIVE,
        store_location__location_type=StoreLocation.TYPE_STORES,
    )
    reserved_this = Decimal("0.000")
    reserved_other = Decimal("0.000")
    for res in active_reservations:
        rem = res.remaining_reserved_qty
        if for_sales_order and res.sales_order_id == for_sales_order.id:
            reserved_this += rem
        else:
            reserved_other += rem

    available_for_order = max(Decimal("0.000"), stores_on_hand - reserved_other)
    unreserved_stores = max(Decimal("0.000"), stores_on_hand - reserved_this - reserved_other)
    return {
        "stores_on_hand": stores_on_hand,
        "reserved_this_order": reserved_this,
        "reserved_other_orders": reserved_other,
        "unreserved_stores": unreserved_stores,
        "available_for_order": available_for_order,
    }


def get_work_order_item_floor_math(work_order: WorkOrder, item: Item, qty_per_unit: Decimal | None = None) -> dict:
    """Compute issued, consumed, scrapped, returned, usable floor stock, remaining demand, floor issue req and shortage."""
    if qty_per_unit is None:
        line = work_order.bom.lines.filter(item=item).first()
        qty_per_unit = line.qty_per_unit if line else Decimal("0.000")

    required_qty = (work_order.planned_qty * qty_per_unit).quantize(Decimal("0.001"))

    agg = {
        m_type: Decimal("0.000")
        for m_type in (
            StockMovement.TYPE_ISSUE,
            StockMovement.TYPE_CONSUMPTION,
            StockMovement.TYPE_SCRAP,
            StockMovement.TYPE_RETURN,
        )
    }
    rows = (
        StockMovement.objects.filter(work_order=work_order, item=item)
        .values("movement_type")
        .annotate(total=Sum("quantity"))
    )
    for row in rows:
        if row["movement_type"] in agg:
            agg[row["movement_type"]] = row["total"] or Decimal("0.000")

    issued = agg[StockMovement.TYPE_ISSUE]
    consumed = agg[StockMovement.TYPE_CONSUMPTION]
    scrapped = agg[StockMovement.TYPE_SCRAP]
    returned = agg[StockMovement.TYPE_RETURN]

    shop_floor_usable = max(Decimal("0.000"), issued - consumed - scrapped - returned)
    remaining_demand = max(Decimal("0.000"), required_qty - consumed)
    floor_issue_requirement = max(Decimal("0.000"), remaining_demand - shop_floor_usable)

    stores_info = get_stores_stock_summary(item, for_sales_order=work_order.sales_order)
    purchase_shortage = max(Decimal("0.000"), floor_issue_requirement - stores_info["available_for_order"])

    return {
        "item_id": item.id,
        "item_code": item.code,
        "item_name": item.name,
        "unit_id": item.unit_id,
        "unit_code": item.unit.code,
        "default_location_id": item.default_location_id,
        "required_qty": str(required_qty),
        "issued_qty": str(issued),
        "consumed_qty": str(consumed),
        "scrapped_qty": str(scrapped),
        "returned_qty": str(returned),
        "shop_floor_qty": str(shop_floor_usable),
        "remaining_demand_qty": str(remaining_demand),
        "floor_issue_requirement": str(floor_issue_requirement),
        "stores_on_hand": str(stores_info["stores_on_hand"]),
        "reserved_this_order": str(stores_info["reserved_this_order"]),
        "reserved_other_orders": str(stores_info["reserved_other_orders"]),
        "unreserved_stores": str(stores_info["unreserved_stores"]),
        "available_in_stores": str(stores_info["available_for_order"]),
        "purchase_shortage": str(purchase_shortage),
    }


def get_work_order_material_status(work_order: WorkOrder) -> list[dict]:
    lines = work_order.bom.lines.select_related("item", "item__unit").all()
    return [get_work_order_item_floor_math(work_order, line.item, line.qty_per_unit) for line in lines]


def compute_order_material_plan(sales_order: SalesOrder) -> dict:
    bom = (
        BOM.objects.filter(sales_order=sales_order, status=BOM.STATUS_APPROVED).prefetch_related("lines__item__unit").first()
        or (
            BOM.objects.filter(product=sales_order.product, sales_order__isnull=True, status=BOM.STATUS_APPROVED)
            .prefetch_related("lines__item__unit")
            .first()
            if sales_order.product_id else None
        )
        or BOM.objects.filter(sales_order=sales_order).prefetch_related("lines__item__unit").first()
        or (
            BOM.objects.filter(product=sales_order.product, sales_order__isnull=True)
            .prefetch_related("lines__item__unit")
            .first()
            if sales_order.product_id else None
        )
    )
    if not bom:
        return {"bom_id": None, "bom_label": None, "bom_status": None, "items": []}

    work_orders = list(WorkOrder.objects.filter(sales_order=sales_order).exclude(status=WorkOrder.STATUS_CANCELLED))
    rows = []
    for line in bom.lines.all():
        item = line.item
        required_qty = (sales_order.quantity * line.qty_per_unit).quantize(Decimal("0.001"))
        issued = Decimal("0.000")
        consumed = Decimal("0.000")
        scrapped = Decimal("0.000")
        returned = Decimal("0.000")
        if work_orders:
            mvs = (
                StockMovement.objects.filter(work_order__in=work_orders, item=item)
                .values("movement_type")
                .annotate(total=Sum("quantity"))
            )
            for row in mvs:
                if row["movement_type"] == StockMovement.TYPE_ISSUE:
                    issued = row["total"] or Decimal("0.000")
                elif row["movement_type"] == StockMovement.TYPE_CONSUMPTION:
                    consumed = row["total"] or Decimal("0.000")
                elif row["movement_type"] == StockMovement.TYPE_SCRAP:
                    scrapped = row["total"] or Decimal("0.000")
                elif row["movement_type"] == StockMovement.TYPE_RETURN:
                    returned = row["total"] or Decimal("0.000")

        shop_floor = max(Decimal("0.000"), issued - consumed - scrapped - returned)
        remaining_demand = max(Decimal("0.000"), required_qty - consumed)
        floor_issue_req = max(Decimal("0.000"), remaining_demand - shop_floor)
        stores_info = get_stores_stock_summary(item, for_sales_order=sales_order)
        short_qty = max(Decimal("0.000"), floor_issue_req - stores_info["available_for_order"])

        rows.append({
            "item_id": item.id,
            "item_code": item.code,
            "item_name": item.name,
            "unit_id": item.unit_id,
            "unit_code": item.unit.code,
            "operation_step": line.operation_step,
            "qty_per_unit": str(line.qty_per_unit),
            "required_qty": str(required_qty),
            "reserved_qty": str(stores_info["reserved_this_order"]),
            "reserved_other_orders": str(stores_info["reserved_other_orders"]),
            "issued_qty": str(issued),
            "consumed_qty": str(consumed),
            "scrapped_qty": str(scrapped),
            "shop_floor_qty": str(shop_floor),
            "remaining_demand_qty": str(remaining_demand),
            "floor_issue_requirement": str(floor_issue_req),
            "available_qty": str(stores_info["available_for_order"]),
            "unreserved_stores_qty": str(stores_info["unreserved_stores"]),
            "stores_on_hand": str(stores_info["stores_on_hand"]),
            "short_qty": str(short_qty),
        })
    return {
        "bom_id": bom.id,
        "bom_label": f"{bom.bom_code} v{bom.version}",
        "bom_status": bom.status,
        "items": rows,
    }


def _upsert_or_close_alert(
    *,
    alert_type: str,
    item: Item,
    sales_order: SalesOrder | None,
    work_order: WorkOrder | None,
    qty: Decimal,
    owner_role: str,
    next_action: str,
    notify_on_create: bool = True,
):
    filters = {"alert_type": alert_type, "item": item, "status": MaterialAlert.STATUS_OPEN}
    if work_order is not None:
        filters["work_order"] = work_order
    else:
        filters["work_order__isnull"] = True

    existing = MaterialAlert.objects.filter(**filters).first()
    if qty > Decimal("0.000"):
        if existing:
            if existing.quantity_needed != qty or existing.next_action != next_action:
                existing.quantity_needed = qty
                existing.next_action = next_action
                existing.save()
            return existing
        alert = MaterialAlert.objects.create(
            alert_type=alert_type,
            item=item,
            unit=item.unit,
            sales_order=sales_order,
            work_order=work_order,
            quantity_needed=qty,
            owner_role=owner_role,
            next_action=next_action,
            status=MaterialAlert.STATUS_OPEN,
        )
        if notify_on_create:
            order_ref = sales_order.order_number if sales_order else item.code
            notify_role(
                role_name=owner_role,
                title=f"{alert.get_alert_type_display()}: {item.code} ({qty} {item.unit.code})",
                message=f"{order_ref}: {next_action}",
                severity=Notification.SEVERITY_ALERT if alert_type == MaterialAlert.TYPE_PURCHASE_SHORTAGE else Notification.SEVERITY_WARNING,
                link_path="/purchasing" if owner_role == ROLE_PURCHASE else "/stores",
                entity_type="MaterialAlert",
                entity_id=alert.id,
            )
        return alert
    else:
        if existing:
            existing.quantity_needed = Decimal("0.000")
            existing.status = MaterialAlert.STATUS_CLOSED
            existing.resolved_at = timezone.now()
            existing.next_action = "Covered / Resolved"
            existing.save()
        return None


def sync_min_stock_alert(item: Item, *, notify_on_create: bool = True):
    stores_on_hand = (
        StockBalance.objects.filter(
            item=item,
            store_location__location_type=StoreLocation.TYPE_STORES,
        ).aggregate(s=Sum("quantity_on_hand"))["s"]
        or Decimal("0.000")
    )
    if item.min_stock > 0 and stores_on_hand < item.min_stock:
        deficit = item.reorder_qty if item.reorder_qty > 0 else (item.min_stock - stores_on_hand)
        _upsert_or_close_alert(
            alert_type=MaterialAlert.TYPE_MIN_STOCK,
            item=item,
            sales_order=None,
            work_order=None,
            qty=deficit,
            owner_role=ROLE_PURCHASE,
            next_action=f"General replenishment: reorder {item.reorder_qty} {item.unit.code} (Stores balance {stores_on_hand} < min {item.min_stock})",
            notify_on_create=notify_on_create,
        )
    else:
        _upsert_or_close_alert(
            alert_type=MaterialAlert.TYPE_MIN_STOCK,
            item=item,
            sales_order=None,
            work_order=None,
            qty=Decimal("0.000"),
            owner_role=ROLE_PURCHASE,
            next_action="Min stock covered",
            notify_on_create=False,
        )


def sync_material_alerts_for_work_order(work_order: WorkOrder, *, notify_on_create: bool = True):
    if work_order.status in (WorkOrder.STATUS_PLANNED, WorkOrder.STATUS_COMPLETED, WorkOrder.STATUS_CANCELLED):
        # Close open WO alerts if completed or cancelled
        if work_order.status in (WorkOrder.STATUS_COMPLETED, WorkOrder.STATUS_CANCELLED):
            MaterialAlert.objects.filter(work_order=work_order, status=MaterialAlert.STATUS_OPEN).update(
                status=MaterialAlert.STATUS_CLOSED,
                resolved_at=timezone.now(),
                quantity_needed=Decimal("0.000"),
                next_action=f"Work order {work_order.status}",
            )
        return

    for line in work_order.bom.lines.select_related("item", "item__unit").all():
        m = get_work_order_item_floor_math(work_order, line.item, line.qty_per_unit)
        issue_req = Decimal(m["floor_issue_requirement"])
        shortage = Decimal(m["purchase_shortage"])
        avail = Decimal(m["available_in_stores"])

        stores_next = (
            f"Issue {min(issue_req, avail)} {line.item.unit.code} from stores to {work_order.wo_number} ({issue_req} {line.item.unit.code} needed on floor)"
            if avail > 0
            else f"Await receipt of {issue_req} {line.item.unit.code} to issue to {work_order.wo_number}"
        )
        _upsert_or_close_alert(
            alert_type=MaterialAlert.TYPE_STORES_ISSUE,
            item=line.item,
            sales_order=work_order.sales_order,
            work_order=work_order,
            qty=issue_req,
            owner_role=ROLE_STORES,
            next_action=stores_next,
            notify_on_create=notify_on_create,
        )
        _upsert_or_close_alert(
            alert_type=MaterialAlert.TYPE_PURCHASE_SHORTAGE,
            item=line.item,
            sales_order=work_order.sales_order,
            work_order=work_order,
            qty=shortage,
            owner_role=ROLE_PURCHASE,
            next_action=f"Raise PR/PO for {shortage} {line.item.unit.code} for {work_order.sales_order.order_number} ({work_order.wo_number})",
            notify_on_create=notify_on_create,
        )
        sync_min_stock_alert(line.item, notify_on_create=notify_on_create)


def sync_all_alerts_for_item(item: Item, *, notify_on_create: bool = True):
    active_wos = WorkOrder.objects.filter(
        bom__lines__item=item,
        status__in=[WorkOrder.STATUS_RELEASED, WorkOrder.STATUS_IN_PROGRESS, WorkOrder.STATUS_ON_HOLD],
    ).distinct()
    for wo in active_wos:
        sync_material_alerts_for_work_order(wo, notify_on_create=notify_on_create)
    sync_min_stock_alert(item, notify_on_create=notify_on_create)


@transaction.atomic
def allocate_stock_to_order(
    *,
    sales_order: SalesOrder,
    item: Item,
    quantity: Decimal,
    store_location: StoreLocation | None = None,
    actor=None,
) -> StockReservation:
    if quantity <= 0:
        raise ValidationError({"quantity": "Allocation quantity must be greater than zero."})

    loc = store_location or item.default_location
    if loc.location_type != StoreLocation.TYPE_STORES:
        raise ValidationError({"store_location": "Stock can only be reserved from a Stores location."})

    balance, _ = StockBalance.objects.select_for_update().get_or_create(
        item=item,
        store_location=loc,
        defaults={"quantity_on_hand": Decimal("0.000")},
    )
    other_reserved = Decimal("0.000")
    own_active = StockReservation.objects.select_for_update().filter(
        item=item,
        store_location=loc,
        status=StockReservation.STATUS_ACTIVE,
    )
    existing_for_order = None
    for r in own_active:
        if r.sales_order_id == sales_order.id:
            existing_for_order = r
        else:
            other_reserved += r.remaining_reserved_qty

    already_reserved_here = existing_for_order.remaining_reserved_qty if existing_for_order else Decimal("0.000")
    unreserved_in_loc = max(Decimal("0.000"), balance.quantity_on_hand - other_reserved - already_reserved_here)
    if quantity > unreserved_in_loc:
        raise ValidationError({
            "quantity": f"Cannot reserve {quantity} {item.unit.code}; only {unreserved_in_loc} {item.unit.code} unreserved in {loc.name}."
        })

    if existing_for_order:
        existing_for_order.reserved_qty += quantity
        existing_for_order.save()
        res = existing_for_order
    else:
        res = StockReservation.objects.create(
            sales_order=sales_order,
            item=item,
            store_location=loc,
            reserved_qty=quantity,
            created_by=actor,
        )

    log_audit(
        actor=actor,
        module="inventory",
        entity_type="StockReservation",
        entity_id=res.id,
        entity_label=f"{sales_order.order_number} / {item.code}",
        action="RESERVE_STOCK",
        new_state=f"{res.remaining_reserved_qty} {item.unit.code}",
        project_id=sales_order.project_id,
        sales_order_id=sales_order.id,
    )
    sync_all_alerts_for_item(item)
    return res


@transaction.atomic
def post_stock_movement(
    *,
    movement_type: str,
    item: Item,
    quantity: Decimal,
    unit_id: int | None = None,
    store_location: StoreLocation | None = None,
    work_order: WorkOrder | None = None,
    sales_order: SalesOrder | None = None,
    reference_number: str = "",
    reason: str = "",
    adjustment_direction: str = "",
    approved_by=None,
    actor=None,
    idempotency_key: str | None = None,
) -> StockMovement:
    if idempotency_key:
        existing = StockMovement.objects.filter(idempotency_key=idempotency_key).first()
        if existing:
            return existing

    if quantity <= 0:
        raise ValidationError({"quantity": "Quantity must be greater than zero."})
    if unit_id and int(unit_id) != item.unit_id:
        raise ValidationError({"unit": f"Invalid unit for {item.code}; expected {item.unit.code}."})

    loc = store_location or item.default_location
    wip_loc = _get_wip_location()
    from_loc = None
    to_loc = None

    if movement_type == StockMovement.TYPE_RECEIPT:
        if loc.location_type != StoreLocation.TYPE_STORES:
            raise ValidationError({"store_location": "Receipts must go into a Stores location."})
        balance, _ = StockBalance.objects.select_for_update().get_or_create(
            item=item, store_location=loc, defaults={"quantity_on_hand": Decimal("0.000")}
        )
        balance.quantity_on_hand += quantity
        balance.save()
        to_loc = loc

    elif movement_type == StockMovement.TYPE_ISSUE:
        if not work_order:
            raise ValidationError({"work_order": "Work order is required when issuing stock to production."})
        wo = WorkOrder.objects.select_for_update().get(pk=work_order.pk)
        if wo.status in (WorkOrder.STATUS_PLANNED, WorkOrder.STATUS_CANCELLED, WorkOrder.STATUS_COMPLETED):
            raise ValidationError({"work_order": f"Cannot issue material to Work Order in {wo.status} state."})
        balance, _ = StockBalance.objects.select_for_update().get_or_create(
            item=item, store_location=loc, defaults={"quantity_on_hand": Decimal("0.000")}
        )

        # Calculate available stock in this location for this order (preserving other orders' reservations)
        active_res = list(
            StockReservation.objects.select_for_update().filter(
                item=item, store_location=loc, status=StockReservation.STATUS_ACTIVE
            )
        )
        other_reserved = sum(
            (r.remaining_reserved_qty for r in active_res if r.sales_order_id != wo.sales_order_id),
            Decimal("0.000"),
        )
        available_for_this_order = max(Decimal("0.000"), balance.quantity_on_hand - other_reserved)
        if quantity > available_for_this_order:
            raise ValidationError({
                "quantity": f"Cannot issue {quantity} {item.unit.code}; only {available_for_this_order} {item.unit.code} available for {wo.sales_order.order_number} in {loc.name} ({other_reserved} {item.unit.code} committed to other orders)."
            })

        # Deduct from balance and consume this order's reservations first
        balance.quantity_on_hand -= quantity
        balance.save()
        to_consume = quantity
        for r in active_res:
            if r.sales_order_id == wo.sales_order_id and to_consume > 0:
                rem = r.remaining_reserved_qty
                take = min(rem, to_consume)
                if take > 0:
                    r.issued_qty += take
                    if r.issued_qty >= r.reserved_qty:
                        r.status = StockReservation.STATUS_FULFILLED
                    r.save()
                    to_consume -= take

        from_loc = loc
        to_loc = wip_loc
        sales_order = wo.sales_order

    elif movement_type in (StockMovement.TYPE_CONSUMPTION, StockMovement.TYPE_SCRAP, StockMovement.TYPE_RETURN):
        if not work_order:
            raise ValidationError({"work_order": f"Work order is required for {movement_type}."})
        wo = WorkOrder.objects.select_for_update().get(pk=work_order.pk)
        floor_math = get_work_order_item_floor_math(wo, item)
        floor_usable = Decimal(floor_math["shop_floor_qty"])
        if quantity > floor_usable:
            raise ValidationError({
                "quantity": f"Cannot record {movement_type.lower()} of {quantity} {item.unit.code}; only {floor_usable} {item.unit.code} usable on floor for {wo.wo_number}."
            })
        from_loc = wip_loc
        sales_order = wo.sales_order
        if movement_type == StockMovement.TYPE_RETURN:
            balance, _ = StockBalance.objects.select_for_update().get_or_create(
                item=item, store_location=loc, defaults={"quantity_on_hand": Decimal("0.000")}
            )
            balance.quantity_on_hand += quantity
            balance.save()
            to_loc = loc

    elif movement_type == StockMovement.TYPE_ADJUSTMENT:
        if not reason.strip():
            raise ValidationError({"reason": "A reason is required for physical count adjustments."})
        if not approved_by:
            raise ValidationError({"approved_by": "Authorized approval is required for physical count adjustments."})
        if adjustment_direction not in ("INCREASE", "DECREASE"):
            raise ValidationError({"adjustment_direction": "Specify INCREASE or DECREASE for stock adjustment."})
        balance, _ = StockBalance.objects.select_for_update().get_or_create(
            item=item, store_location=loc, defaults={"quantity_on_hand": Decimal("0.000")}
        )
        if adjustment_direction == "DECREASE":
            if quantity > balance.quantity_on_hand:
                raise ValidationError({"quantity": "Adjustment decrease cannot result in negative stock."})
            balance.quantity_on_hand -= quantity
            from_loc = loc
        else:
            balance.quantity_on_hand += quantity
            to_loc = loc
        balance.save()
    else:
        raise ValidationError({"movement_type": f"Unsupported movement type: {movement_type}"})

    mv = StockMovement.objects.create(
        movement_type=movement_type,
        item=item,
        quantity=quantity,
        unit=item.unit,
        from_location=from_loc,
        to_location=to_loc,
        work_order=work_order,
        sales_order=sales_order,
        reference_number=reference_number,
        reason=reason,
        adjustment_direction=adjustment_direction,
        approved_by=approved_by,
        created_by=actor,
        idempotency_key=idempotency_key or None,
    )

    log_audit(
        actor=actor,
        module="inventory",
        entity_type="StockMovement",
        entity_id=mv.id,
        entity_label=f"{movement_type} {quantity} {item.unit.code} {item.code}",
        action=f"STOCK_{movement_type}",
        new_state=f"{quantity} {item.unit.code}",
        reason=reason,
        project_id=sales_order.project_id if sales_order else (work_order.project_id if work_order else None),
        sales_order_id=sales_order.id if sales_order else (work_order.sales_order_id if work_order else None),
        details={"reference": reference_number, "work_order": work_order.wo_number if work_order else None},
    )

    sync_all_alerts_for_item(item)
    return mv
