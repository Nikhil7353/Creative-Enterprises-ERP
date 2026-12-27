import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft, ChevronRight, Edit2, Eye, ImageOff, ImagePlus, LayoutGrid, List, MoreVertical, Package, Plus, Power, Tags, Target, X,
} from 'lucide-react';
import { ApiError, api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  DataTable,
  DetailDrawer,
  EmptyState,
  ErrorBanner,
  FilterBar,
  LoadingState,
  Modal,
  PageHeader,
  SelectDropdown,
  ViewToggle,
} from '../../components/ui';
import type { ProductCategoryItem, ProductItem, UnitItem } from '../../types/erp';
import { formatDate, useNarrowScreen } from './leadUi';

const MAX_PHOTOS = 5;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

type StatusFilter = 'ACTIVE' | 'INACTIVE' | 'ALL';

type ProductForm = {
  code: string;
  name: string;
  category: string;
  unit: string;
  default_dimensions: string;
  default_load_capacity: string;
  default_finish: string;
  default_wheel_details: string;
  base_selling_price_inr: string;
  description: string;
  is_active: boolean;
};

const emptyForm: ProductForm = {
  code: '',
  name: '',
  category: '',
  unit: '',
  default_dimensions: '',
  default_load_capacity: '',
  default_finish: '',
  default_wheel_details: '',
  base_selling_price_inr: '',
  description: '',
  is_active: true,
};

/** "₹4,500" for whole rupees, "₹4,500.50" otherwise. */
function priceText(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '₹0';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

function changedOn(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Only the specifications that were filled in. */
function productSpecs(p: ProductItem) {
  return [
    { label: 'Size', value: p.default_dimensions },
    { label: 'Load capacity', value: p.default_load_capacity },
    { label: 'Finish', value: p.default_finish },
    { label: 'Wheels / mounting', value: p.default_wheel_details },
  ].filter((spec) => spec.value?.trim());
}

function usageText(p: ProductItem): string {
  const u = p.usage;
  if (!u) return '';
  const parts: string[] = [];
  if (u.open_leads) parts.push(`In ${u.open_leads} open lead${u.open_leads === 1 ? '' : 's'}`);
  if (u.quotations) parts.push(`quoted ${u.quotations} time${u.quotations === 1 ? '' : 's'}`);
  if (u.last_quoted_on) parts.push(`last quoted ${formatDate(u.last_quoted_on)}`);
  const text = parts.join(' · ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/** Server field errors as { field: first message }. */
function fieldErrorsFrom(err: unknown): Record<string, string> {
  if (!(err instanceof ApiError) || !err.data || typeof err.data !== 'object') return {};
  const out: Record<string, string> = {};
  Object.entries(err.data as Record<string, unknown>).forEach(([key, val]) => {
    if (Array.isArray(val) && val.length) out[key] = String(val[0]);
    else if (typeof val === 'string') out[key] = val;
  });
  return out;
}

function ProductGallery({ product }: { product: ProductItem }) {
  const [position, setPosition] = useState(0);
  const preview = useRef<HTMLDialogElement>(null);
  const swiped = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const photos = product.images?.slice(0, MAX_PHOTOS) || [];
  if (!photos.length) return null;
  const index = Math.min(position, photos.length - 1);
  const move = (step: number) => setPosition(Math.max(0, Math.min(index + step, photos.length - 1)));
  const controls = photos.length > 1 && (
    <div className="gallery-controls" onClick={(event) => event.stopPropagation()}>
      <button type="button" aria-label="Previous product photo" disabled={index === 0} onClick={() => move(-1)}><ChevronLeft size={18} /></button>
      <button type="button" aria-label="Next product photo" disabled={index === photos.length - 1} onClick={() => move(1)}><ChevronRight size={18} /></button>
    </div>
  );

  return (
    <div className="product-gallery" role="group" aria-label={`Photos of ${product.name}`}>
      <button type="button" className="gallery-opener" aria-haspopup="dialog"
        aria-label={`Enlarge photo ${index + 1} of ${product.name}`}
        onPointerDown={() => { swiped.current = false; }}
        onClick={(event) => {
          event.stopPropagation();
          if (!swiped.current || event.detail === 0) preview.current?.showModal();
        }}>
      <span className="product-gallery-track" style={{ transform: `translateX(-${index * 100}%)` }}
        onTouchStart={(event) => { touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY }; }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={(event) => {
          if (!touch.current) return;
          const dx = event.changedTouches[0].clientX - touch.current.x;
          const dy = event.changedTouches[0].clientY - touch.current.y;
          touch.current = null;
          if (Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy)) {
            swiped.current = true;
            move(dx < 0 ? 1 : -1);
          }
        }}>
        {photos.map((photo, i) => <img key={photo.id} src={photo.image} draggable={false}
          aria-hidden={i !== index} alt={`${product.name}, photo ${i + 1}`} />)}
      </span>
      </button>
      <dialog ref={preview} className="photo-preview" aria-label={`Enlarged photo of ${product.name}`}
        onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
        onClick={(event) => {
          event.stopPropagation();
          if (event.target === event.currentTarget) preview.current?.close();
        }}>
        <div className="photo-preview-header">
          <strong>{product.name} · {index + 1} / {photos.length}</strong>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => preview.current?.close()}>Close</button>
        </div>
        <div className="photo-preview-stage">
          <img src={photos[index].image} alt={`${product.name}, photo ${index + 1}`} />
          {controls}
        </div>
      </dialog>
      {photos.length > 1 && <>
        <span className="gallery-count" aria-live="polite">{index + 1} / {photos.length}</span>
        {controls}
      </>}
    </div>
  );
}

export function SalesProductsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const isOwner = Boolean(user?.roles.includes('Owner'));
  const { showSuccess, showError } = useToast();
  const isPhone = useNarrowScreen(640);

  const categoryRow = useRef<HTMLDivElement>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [categories, setCategories] = useState<ProductCategoryItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [viewMode, setViewMode] = useState<'GRID' | 'TABLE'>('GRID');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ACTIVE');
  const [noPhotosOnly, setNoPhotosOnly] = useState(false);
  const [search, setSearch] = useState('');

  const [selected, setSelected] = useState<ProductItem | null>(null);
  const [menu, setMenu] = useState<{ product: ProductItem; top: number; left: number } | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductItem | null>(null);
  const [form, setForm] = useState<ProductForm>({ ...emptyForm });
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [removeIds, setRemoveIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const [newCategory, setNewCategory] = useState<string | null>(null);
  const [categoryError, setCategoryError] = useState('');
  const [addingCategory, setAddingCategory] = useState(false);

  const [manageOpen, setManageOpen] = useState(false);
  const [allCategories, setAllCategories] = useState<ProductCategoryItem[]>([]);
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [manageError, setManageError] = useState('');
  const [manageBusy, setManageBusy] = useState(false);

  const showTable = viewMode === 'TABLE' && !isPhone;

  /* ---------- data ---------- */

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [prods, uns, cats] = await Promise.all([
        api.get<ProductItem[]>('/masters/products/'),
        api.get<UnitItem[]>('/masters/units/'),
        api.get<ProductCategoryItem[]>('/masters/product-categories/'),
      ]);
      setProducts(prods);
      setUnits(uns);
      setCategories(cats);
      setSelected((current) => (current ? prods.find((p) => p.id === current.id) || null : null));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load products.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  // Opened from a link such as the Activity page: ?product=<id> opens that product.
  useEffect(() => {
    const id = searchParams.get('product');
    if (!id || loading) return;
    const match = products.find((item) => String(item.id) === id);
    if (match) setSelected(match);
    else showError('That product is not in your list.');
    const next = new URLSearchParams(searchParams);
    next.delete('product');
    setSearchParams(next, { replace: true });
  }, [searchParams, loading]);

  /* ---------- category row (scrolls sideways, arrows on hover) ---------- */

  // Active categories, then any retired category that products still use.
  const categoryNames = useMemo(() => {
    const names = categories.map((c) => c.name);
    products.forEach((p) => { if (p.category && !names.includes(p.category)) names.push(p.category); });
    return names;
  }, [categories, products]);

  useEffect(() => {
    const row = categoryRow.current;
    if (!row) return undefined;
    const update = () => setScrollEdges({
      left: row.scrollLeft > 1,
      right: row.scrollLeft + row.clientWidth < row.scrollWidth - 1,
    });
    const navigation = row.parentElement;
    if (!navigation) return undefined;
    let idleTimer: number | undefined;
    const onScroll = () => {
      update();
      navigation.classList.add('is-scrolling');
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => navigation.classList.remove('is-scrolling'), 1000);
    };
    const resize = () => {
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const count = row.children.length;
      const cardWidth = row.clientWidth < 520 ? 120 : 155;
      navigation.classList.toggle('has-overflow', navigation.clientWidth < count * (cardWidth + gap) - gap);
      const slots = Math.max(1, Math.min(count, Math.floor((row.clientWidth + gap) / (cardWidth + gap))));
      row.style.gridAutoColumns = `calc((100% - ${(slots - 1) * gap}px) / ${slots})`;
      update();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(navigation);
    observer.observe(row);
    row.addEventListener('scroll', onScroll, { passive: true });
    resize();
    return () => {
      observer.disconnect();
      row.removeEventListener('scroll', onScroll);
      window.clearTimeout(idleTimer);
    };
  }, [categoryNames.length, loading]);

  function scrollCategories(direction: number) {
    const row = categoryRow.current;
    if (!row) return;
    const pageWidth = row.clientWidth + parseFloat(getComputedStyle(row).columnGap);
    row.scrollBy({ left: direction * pageWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  /* ---------- ⋮ menu ---------- */

  useEffect(() => {
    if (!menu) return undefined;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-product-action-surface]')) return;
      setMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    const closeOnViewportChange = () => setMenu(null);
    document.addEventListener('pointerdown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('resize', closeOnViewportChange);
    window.addEventListener('scroll', closeOnViewportChange, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('resize', closeOnViewportChange);
      window.removeEventListener('scroll', closeOnViewportChange, true);
    };
  }, [menu]);

  function toggleMenu(event: React.MouseEvent<HTMLButtonElement>, product: ProductItem) {
    event.stopPropagation();
    if (menu?.product.id === product.id) {
      setMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 232;
    const height = 200;
    setMenu({
      product,
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
  }

  function renderMenuTrigger(p: ProductItem) {
    return (
      <button
        type="button"
        className="lead-card-menu"
        aria-label={`More actions for ${p.code}`}
        aria-haspopup="menu"
        aria-expanded={menu?.product.id === p.id}
        data-product-action-surface
        onClick={(event) => toggleMenu(event, p)}
      >
        <MoreVertical size={16} />
      </button>
    );
  }

  /* ---------- actions ---------- */

  function startLead(p: ProductItem) {
    setMenu(null);
    navigate(`/sales/leads?new=1&product=${p.id}`);
  }

  async function toggleActive(p: ProductItem) {
    setMenu(null);
    try {
      await api.patch(`/masters/products/${p.id}/`, { is_active: !p.is_active });
      showSuccess(p.is_active
        ? `${p.code} is now inactive. It no longer shows when picking products for a lead.`
        : `${p.code} is active again.`);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to change the product.');
    }
  }

  function defaultUnitId(): string {
    const nos = units.find((u) => ['nos', 'no', 'no.', 'nos.', 'pcs', 'pc'].includes(u.code.trim().toLowerCase()));
    const unit = nos || units[0];
    return unit ? String(unit.id) : '';
  }

  function openCreate() {
    setMenu(null);
    setEditing(null);
    setForm({
      ...emptyForm,
      unit: defaultUnitId(),
      category: categoryFilter !== 'ALL' && categories.some((c) => c.name === categoryFilter) ? categoryFilter : '',
    });
    setFormErrors({});
    setNewFiles([]);
    setRemoveIds([]);
    setNewCategory(null);
    setModalOpen(true);
  }

  function openEdit(p: ProductItem) {
    setMenu(null);
    setEditing(p);
    setForm({
      code: p.code,
      name: p.name,
      category: p.category,
      unit: String(p.unit),
      default_dimensions: p.default_dimensions || '',
      default_load_capacity: p.default_load_capacity || '',
      default_finish: p.default_finish || '',
      default_wheel_details: p.default_wheel_details || '',
      base_selling_price_inr: String(Number(p.base_selling_price_inr || 0)),
      description: p.description || '',
      is_active: p.is_active,
    });
    setFormErrors({});
    setNewFiles([]);
    setRemoveIds([]);
    setNewCategory(null);
    setModalOpen(true);
  }

  /** Change form fields and clear the red error under each changed one. */
  function updateForm(patch: Partial<ProductForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setFormErrors((current) => {
      const keys = Object.keys(patch).filter((key) => key in current);
      if (!keys.length) return current;
      const next = { ...current };
      keys.forEach((key) => delete next[key]);
      return next;
    });
  }

  const keptPhotos = (editing?.images || []).filter((img) => !removeIds.includes(img.id));
  const photoCount = keptPhotos.length + newFiles.length;

  const newPreviews = useMemo(() => newFiles.map((file) => URL.createObjectURL(file)), [newFiles]);
  useEffect(() => () => { newPreviews.forEach((url) => URL.revokeObjectURL(url)); }, [newPreviews]);

  function addPhotos(files: File[]) {
    const room = MAX_PHOTOS - photoCount;
    const wrongType = files.find((f) => !PHOTO_TYPES.includes(f.type));
    const tooBig = files.find((f) => f.size > PHOTO_MAX_BYTES);
    const good = files.filter((f) => PHOTO_TYPES.includes(f.type) && f.size <= PHOTO_MAX_BYTES);
    let message = '';
    if (wrongType) message = `${wrongType.name} is not a JPG, PNG, WebP or GIF photo.`;
    else if (tooBig) message = `${tooBig.name} is larger than 5 MB.`;
    if (good.length > room) message = `A product can have up to ${MAX_PHOTOS} photos, so only ${room} more ${room === 1 ? 'was' : 'were'} added.`;
    setNewFiles((current) => [...current, ...good.slice(0, Math.max(0, room))]);
    setFormErrors((current) => {
      const next = { ...current };
      if (message) next.images = message;
      else delete next.images;
      return next;
    });
  }

  function formProblems(): Record<string, string> {
    const problems: Record<string, string> = {};
    if (!form.name.trim()) problems.name = 'Enter the product name.';
    if (!form.code.trim()) problems.code = 'Enter a short code, e.g. PT-300.';
    if (!form.category) problems.category = 'Pick a category.';
    if (!form.unit) problems.unit = 'Pick how it is sold.';
    const price = Number(form.base_selling_price_inr);
    if (form.base_selling_price_inr.trim() === '' || !Number.isFinite(price)) problems.base_selling_price_inr = 'Enter the selling price.';
    else if (price < 0) problems.base_selling_price_inr = 'The price cannot be below zero.';
    return problems;
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const problems = formProblems();
    setFormErrors(problems);
    if (Object.keys(problems).length) return;
    setSaving(true);
    try {
      const code = form.code.trim().toUpperCase();
      const payload = new FormData();
      payload.append('code', code);
      payload.append('name', form.name.trim());
      payload.append('category', form.category);
      payload.append('unit', form.unit);
      payload.append('default_dimensions', form.default_dimensions.trim());
      payload.append('default_load_capacity', form.default_load_capacity.trim());
      payload.append('default_finish', form.default_finish.trim());
      payload.append('default_wheel_details', form.default_wheel_details.trim());
      payload.append('base_selling_price_inr', Number(form.base_selling_price_inr).toFixed(2));
      payload.append('description', form.description.trim());
      payload.append('is_active', String(form.is_active));
      newFiles.forEach((file) => payload.append('images', file));
      removeIds.forEach((id) => payload.append('remove_image_ids', String(id)));
      if (editing) {
        await api.patch(`/masters/products/${editing.id}/`, payload);
        showSuccess(`${code} saved.`);
      } else {
        await api.post('/masters/products/', payload);
        showSuccess(`${code} added to the catalogue.`);
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      if (Object.keys(fields).length) setFormErrors(fields);
      showError(err instanceof Error ? err.message : 'Unable to save the product.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddCategory() {
    const name = (newCategory || '').replace(/\s+/g, ' ').trim();
    if (name.length < 2) {
      setCategoryError('Type the category name.');
      return;
    }
    setAddingCategory(true);
    try {
      const created = await api.post<ProductCategoryItem>('/masters/product-categories/', { name });
      setCategories((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
      updateForm({ category: created.name });
      setNewCategory(null);
      setCategoryError('');
      showSuccess(`Category "${created.name}" added.`);
    } catch (err) {
      setCategoryError(fieldErrorsFrom(err).name || (err instanceof Error ? err.message : 'Unable to add the category.'));
    } finally {
      setAddingCategory(false);
    }
  }

  /* ---------- manage categories (Owner) ---------- */

  async function openManage() {
    setManageOpen(true);
    setRenaming(null);
    setManageError('');
    try {
      setAllCategories(await api.get<ProductCategoryItem[]>('/masters/product-categories/?all=1'));
    } catch (err) {
      setManageError(err instanceof Error ? err.message : 'Unable to load categories.');
    }
  }

  async function changeCategory(cat: ProductCategoryItem, patch: Partial<Pick<ProductCategoryItem, 'name' | 'is_active'>>) {
    setManageBusy(true);
    setManageError('');
    try {
      const saved = await api.patch<ProductCategoryItem>(`/masters/product-categories/${cat.id}/`, patch);
      setAllCategories((current) => current.map((c) => (c.id === cat.id ? saved : c)).sort((a, b) => a.name.localeCompare(b.name)));
      setRenaming(null);
      if (patch.name && categoryFilter === cat.name) setCategoryFilter(saved.name);
      if (patch.is_active === false && categoryFilter === cat.name && !cat.product_count) setCategoryFilter('ALL');
      showSuccess(patch.name ? `Renamed to "${saved.name}".` : saved.is_active ? `"${saved.name}" is back in the list.` : `"${saved.name}" retired. Products in it keep it.`);
      await loadData();
    } catch (err) {
      setManageError(fieldErrorsFrom(err).name || (err instanceof Error ? err.message : 'Unable to change the category.'));
    } finally {
      setManageBusy(false);
    }
  }

  /* ---------- filtering ---------- */

  const byStatus = products.filter((p) => (statusFilter === 'ALL' ? true : statusFilter === 'ACTIVE' ? p.is_active : !p.is_active));
  const inactiveCount = products.filter((p) => !p.is_active).length;
  const activeCount = products.length - inactiveCount;
  const noPhotoCount = byStatus.filter((p) => !p.images?.length).length;

  const filtered = byStatus.filter((p) => {
    if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
    if (noPhotosOnly && p.images?.length) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = `${p.code} ${p.name} ${p.category} ${p.default_dimensions} ${p.default_load_capacity} ${p.default_finish} ${p.default_wheel_details} ${p.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const filtersOn = categoryFilter !== 'ALL' || noPhotosOnly || Boolean(search.trim()) || statusFilter !== 'ACTIVE';

  function clearFilters() {
    setCategoryFilter('ALL');
    setNoPhotosOnly(false);
    setSearch('');
    setStatusFilter('ACTIVE');
  }

  /* ---------- pieces ---------- */

  const categoryOptions = useMemo(() => {
    const names = categories.map((c) => c.name);
    // A product in a retired category keeps it while being edited.
    if (form.category && !names.includes(form.category)) names.push(form.category);
    return names.map((name) => ({ value: name, label: name, subtext: categories.some((c) => c.name === name) ? undefined : 'Retired category' }));
  }, [categories, form.category]);

  const unitOptions = units.map((u) => ({ value: String(u.id), label: u.name ? `${u.code} — ${u.name}` : u.code }));

  const priceChanged = Boolean(editing) && form.base_selling_price_inr.trim() !== ''
    && Number(form.base_selling_price_inr) !== Number(editing?.base_selling_price_inr || 0);

  function renderCard(p: ProductItem) {
    const specs = productSpecs(p);
    const usage = p.usage?.open_leads ? `In ${p.usage.open_leads} open lead${p.usage.open_leads === 1 ? '' : 's'}` : '';
    const firstPhoto = p.images?.[0]?.image;
    return (
      <article key={p.id} className={`prod-card${p.is_active ? '' : ' is-inactive'}`} onClick={() => setSelected(p)}>
        {isPhone ? (
          <div className="prod-thumb">
            {firstPhoto ? <img src={firstPhoto} alt="" /> : <ImageOff size={22} strokeWidth={1.5} aria-hidden="true" />}
          </div>
        ) : p.images?.length ? (
          <ProductGallery product={p} />
        ) : (
          <div className="product-image-placeholder prod-no-photo">
            <ImageOff size={24} strokeWidth={1.5} aria-hidden="true" />
            <button type="button" className="lead-link-btn" onClick={(event) => { event.stopPropagation(); openEdit(p); }}>
              <ImagePlus size={14} aria-hidden="true" /> Add photos
            </button>
          </div>
        )}
        <div className="prod-card-body">
          <div className="prod-card-top">
            <span className="prod-category">{p.category}</span>
            {!p.is_active && <span className="prod-inactive-tag">Inactive</span>}
            {renderMenuTrigger(p)}
          </div>
          <h3 className="prod-name">{p.name}</h3>
          <div className="prod-code">{p.code}</div>
          {specs.length > 0 && <div className="prod-specs">{specs.map((s) => s.value).join(' · ')}</div>}
          <div className="prod-card-foot">
            <div className="prod-price">
              <strong className="num">{priceText(p.base_selling_price_inr)}</strong>
              <span> / {p.unit_code}</span>
              {usage && <div className="prod-usage">{usage}</div>}
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={(event) => { event.stopPropagation(); startLead(p); }}
              title={`Start a new lead for ${p.name}`}>
              <Target size={13} aria-hidden="true" />
              <span>New lead</span>
            </button>
          </div>
        </div>
      </article>
    );
  }

  const sel = selected;
  const selSpecs = sel ? productSpecs(sel) : [];
  const selUsage = sel ? usageText(sel) : '';
  const lastChange = sel?.price_history?.[0];

  return (
    <div>
      <PageHeader
        title="Products"
        meta={
          !loading && products.length > 0 && (
            <span className="lead-summary">
              <strong>{activeCount} product{activeCount === 1 ? '' : 's'}</strong>
              {inactiveCount > 0 && (
                <>
                  {' · '}
                  <button type="button" className="prod-summary-link" aria-pressed={statusFilter === 'INACTIVE'}
                    onClick={() => setStatusFilter((v) => (v === 'INACTIVE' ? 'ACTIVE' : 'INACTIVE'))}>
                    {inactiveCount} inactive
                  </button>
                </>
              )}
              {noPhotoCount > 0 && (
                <>
                  {' · '}
                  <button type="button" className="prod-summary-link" aria-pressed={noPhotosOnly} onClick={() => setNoPhotosOnly((v) => !v)}>
                    {noPhotoCount} without photos
                  </button>
                </>
              )}
            </span>
          )
        }
        actions={
          <>
            {isOwner && (
              <button type="button" className="btn btn-secondary" onClick={() => void openManage()}>
                <Tags size={16} aria-hidden="true" />
                <span>Categories</span>
              </button>
            )}
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} aria-hidden="true" />
              <span>Add product</span>
            </button>
          </>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      {!loading && products.length > 0 && (
        <section className="category-navigation" aria-label="Filter by product category">
          <button type="button" className="category-arrow" disabled={!scrollEdges.left} aria-label="Scroll categories left" onClick={() => scrollCategories(-1)}><ChevronLeft size={18} /></button>
          <div className="catalog-categories" ref={categoryRow}>
            {['ALL', ...categoryNames].map((category) => {
              const count = category === 'ALL' ? byStatus.length : byStatus.filter((p) => p.category === category).length;
              return (
                <button key={category} type="button" aria-pressed={categoryFilter === category} onClick={() => setCategoryFilter(category)}>
                  <span>{category === 'ALL' ? 'All products' : category}</span>
                  <strong>{count}</strong>
                </button>
              );
            })}
          </div>
          <button type="button" className="category-arrow" disabled={!scrollEdges.right} aria-label="Scroll categories right" onClick={() => scrollCategories(1)}><ChevronRight size={18} /></button>
        </section>
      )}

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search name, code, size, finish…"
        filters={
          (inactiveCount > 0 || statusFilter !== 'ACTIVE') ? (
            <SelectDropdown
              ariaLabel="Product status"
              icon={Package}
              value={statusFilter}
              defaultValue="ACTIVE"
              highlightWhenSet
              minWidth={170}
              onChange={(value) => setStatusFilter(value as StatusFilter)}
              options={[
                { value: 'ACTIVE', label: 'Active products' },
                { value: 'INACTIVE', label: `Inactive (${inactiveCount})` },
                { value: 'ALL', label: 'Active and inactive' },
              ]}
            />
          ) : undefined
        }
        rightSlot={
          <>
            {noPhotosOnly && (
              <button type="button" className="lead-quick-chip" onClick={() => setNoPhotosOnly(false)}>
                Without photos <X size={12} aria-hidden="true" />
              </button>
            )}
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{filtered.length} shown</span>
            {!isPhone && (
              <ViewToggle
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'GRID', label: 'Cards', icon: <LayoutGrid size={14} /> },
                  { value: 'TABLE', label: 'Table', icon: <List size={14} /> },
                ]}
              />
            )}
          </>
        }
      />

      {loading ? (
        <LoadingState label="Loading products…" />
      ) : products.length === 0 ? (
        <EmptyState
          title="No products yet"
          description="Add the first product with its price, size and photos. Salespeople can then pick it on leads and quotations."
          action={
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={15} />
              <span>Add product</span>
            </button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No products match"
          description={search.trim() ? `Nothing matches "${search.trim()}" with these filters.` : 'No products in this view.'}
          action={filtersOn ? <button type="button" className="btn btn-secondary" onClick={clearFilters}>Clear filters</button> : undefined}
        />
      ) : !showTable ? (
        <div className="prod-grid">{filtered.map(renderCard)}</div>
      ) : (
        <DataTable<ProductItem>
          rows={filtered}
          rowKey={(p) => p.id}
          onRowClick={(p) => setSelected(p)}
          columns={[
            {
              key: 'prod',
              header: 'Product',
              render: (p) => (
                <div className="prod-table-name">
                  <span className="prod-table-thumb">
                    {p.images?.[0] ? <img src={p.images[0].image} alt="" /> : <ImageOff size={16} strokeWidth={1.5} aria-hidden="true" />}
                  </span>
                  <span>
                    <strong>{p.name}</strong>
                    <span className="prod-table-code">{p.code}{!p.is_active && <span className="prod-inactive-tag">Inactive</span>}</span>
                  </span>
                </div>
              ),
            },
            { key: 'cat', header: 'Category', render: (p) => <span className="prod-category">{p.category}</span> },
            {
              key: 'specs',
              header: 'Specifications',
              render: (p) => {
                const specs = productSpecs(p);
                return specs.length ? <span className="prod-table-specs">{specs.map((s) => s.value).join(' · ')}</span> : <span className="muted">—</span>;
              },
            },
            {
              key: 'leads',
              header: 'Open leads',
              align: 'right',
              render: (p) => <span className="num">{p.usage?.open_leads || <span className="muted">—</span>}</span>,
            },
            {
              key: 'price',
              header: 'Price',
              align: 'right',
              render: (p) => (
                <span className="num prod-table-price">{priceText(p.base_selling_price_inr)}<span className="muted"> / {p.unit_code}</span></span>
              ),
            },
            {
              key: 'actions',
              header: '',
              render: (p) => (
                <div className="row-actions prod-row-actions" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => startLead(p)} title={`Start a new lead for ${p.name}`}>
                    <Target size={13} aria-hidden="true" />
                    <span>New lead</span>
                  </button>
                  {renderMenuTrigger(p)}
                </div>
              ),
            },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(sel)}
        onClose={() => setSelected(null)}
        title={sel ? sel.name : ''}
        subtitle={sel ? `${sel.code} · ${sel.category}` : undefined}
        badge={sel && !sel.is_active ? <span className="prod-inactive-tag">Inactive</span> : null}
        footer={
          sel ? (
            <div className="lead-drawer-footer">
              <button type="button" className="btn btn-secondary" onClick={() => openEdit(sel)}>
                <Edit2 size={14} aria-hidden="true" />
                <span>Edit</span>
              </button>
              <button type="button" className="btn btn-primary lead-drawer-primary" onClick={() => startLead(sel)}>
                <Target size={14} aria-hidden="true" />
                <span>New lead for this product</span>
              </button>
            </div>
          ) : null
        }
      >
        {sel && (
          <>
            {sel.images?.length ? (
              <ProductGallery key={sel.id} product={sel} />
            ) : (
              <div className="product-image-placeholder prod-no-photo">
                <ImageOff size={26} strokeWidth={1.5} aria-hidden="true" />
                <span>No photos yet</span>
                <button type="button" className="lead-link-btn" onClick={() => openEdit(sel)}>
                  <ImagePlus size={14} aria-hidden="true" /> Add photos
                </button>
              </div>
            )}

            <div className="lead-details-card prod-price-card">
              <div className="lead-detail-label">Selling price</div>
              <div className="prod-price-big num">
                {priceText(sel.base_selling_price_inr)} <span className="muted">/ {sel.unit_code}</span>
              </div>
              {lastChange && (
                <div className="prod-price-note">
                  Was {priceText(lastChange.old_price_inr)} until {changedOn(lastChange.changed_at)}
                  {lastChange.changed_by_name ? ` · changed by ${lastChange.changed_by_name}` : ''}
                </div>
              )}
              <div className="prod-usage-line">{selUsage || 'Not on any open lead or quotation yet.'}</div>
            </div>

            <div className="lead-section-label">Specifications</div>
            {selSpecs.length ? (
              <div className="lead-details-card">
                {selSpecs.map((spec) => (
                  <div key={spec.label}>
                    <div className="lead-detail-label">{spec.label}</div>
                    <div className="lead-detail-value">{spec.value}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="lead-empty">
                No size, load or finish added yet.{' '}
                <button type="button" className="lead-link-btn" onClick={() => openEdit(sel)}>Add them</button>
              </p>
            )}

            {sel.description?.trim() && (
              <>
                <div className="lead-section-label">Description</div>
                <div className="lead-notes-card"><p className="lead-notes-text">{sel.description}</p></div>
              </>
            )}

            {Boolean(sel.price_history?.length) && (
              <>
                <div className="lead-section-label">Price history</div>
                <ul className="prod-history">
                  {sel.price_history!.map((row, i) => (
                    <li key={`${row.changed_at}-${i}`}>
                      <span className="num">{priceText(row.old_price_inr)} → <strong>{priceText(row.new_price_inr)}</strong></span>
                      <span className="muted">{changedOn(row.changed_at)}{row.changed_by_name ? ` · ${row.changed_by_name}` : ''}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </DetailDrawer>

      {menu && (
        <div
          className="lead-action-menu"
          role="menu"
          aria-label={`Actions for ${menu.product.code}`}
          data-product-action-surface
          style={{ top: menu.top, left: menu.left }}
        >
          {sel?.id !== menu.product.id && (
            <button type="button" className="lead-action-item" role="menuitem" onClick={() => { setSelected(menu.product); setMenu(null); }}>
              <Eye size={15} /><span className="lead-action-label">Open</span>
            </button>
          )}
          <button type="button" className="lead-action-item" role="menuitem" onClick={() => openEdit(menu.product)}>
            <Edit2 size={15} /><span className="lead-action-label">Edit product</span>
          </button>
          <button type="button" className="lead-action-item" role="menuitem" onClick={() => startLead(menu.product)}>
            <Target size={15} /><span className="lead-action-label">New lead</span>
          </button>
          <button type="button" className="lead-action-item lead-action-group-start" role="menuitem" onClick={() => void toggleActive(menu.product)}>
            <Power size={15} />
            <span className="lead-action-label">{menu.product.is_active ? 'Make inactive' : 'Make active'}</span>
          </button>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => { if (!saving) setModalOpen(false); }} title={editing ? `Edit ${editing.code}` : 'Add product'}>
        <form onSubmit={handleSave} noValidate className="lead-form">
          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>1</span> Product</h3>
            <div className="field">
              <label htmlFor="prod-name">Product name *</label>
              <input id="prod-name" className="input" value={form.name} placeholder="e.g. Platform trolley 300 kg"
                aria-invalid={Boolean(formErrors.name)} onChange={(e) => updateForm({ name: e.target.value })} />
              {formErrors.name && <small className="field-error">{formErrors.name}</small>}
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="prod-code">Code *</label>
                <input id="prod-code" className="input" value={form.code} placeholder="e.g. PT-300"
                  aria-invalid={Boolean(formErrors.code)} onChange={(e) => updateForm({ code: e.target.value.toUpperCase() })} />
                {formErrors.code && <small className="field-error">{formErrors.code}</small>}
              </div>
              <div className="field">
                <label>Category *</label>
                <SelectDropdown
                  ariaLabel="Category"
                  value={form.category}
                  placeholder="Pick a category…"
                  searchable
                  options={categoryOptions}
                  onChange={(value) => updateForm({ category: value })}
                  footerAction={{
                    label: 'Add new category',
                    onClick: (searchText) => { setNewCategory(searchText || ''); setCategoryError(''); },
                  }}
                />
                {formErrors.category && <small className="field-error">{formErrors.category}</small>}
              </div>
            </div>
            {newCategory !== null && (
              <div className="prod-new-category">
                <label htmlFor="prod-new-category">New category</label>
                <div className="prod-new-category-row">
                  <input id="prod-new-category" className="input" autoFocus value={newCategory} placeholder="e.g. Hospital trolley"
                    onChange={(e) => { setNewCategory(e.target.value); setCategoryError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleAddCategory(); } }} />
                  <button type="button" className="btn btn-primary btn-sm" disabled={addingCategory} onClick={() => void handleAddCategory()}>
                    {addingCategory ? 'Adding…' : 'Add'}
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setNewCategory(null); setCategoryError(''); }}>Cancel</button>
                </div>
                {categoryError && <small className="field-error">{categoryError}</small>}
              </div>
            )}
            <div className="field">
              <label htmlFor="prod-description">Description</label>
              <textarea id="prod-description" className="textarea" rows={2} value={form.description}
                placeholder="What it is used for, material, anything the customer asks about"
                onChange={(e) => updateForm({ description: e.target.value })} />
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>2</span> Price and unit</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="prod-price">Selling price *</label>
                <div className="prod-rupee-input">
                  <span aria-hidden="true">₹</span>
                  <input id="prod-price" className="input" type="number" inputMode="decimal" min="0" step="0.01" placeholder="e.g. 4500"
                    value={form.base_selling_price_inr} aria-invalid={Boolean(formErrors.base_selling_price_inr)}
                    onChange={(e) => updateForm({ base_selling_price_inr: e.target.value })} />
                </div>
                {formErrors.base_selling_price_inr && <small className="field-error">{formErrors.base_selling_price_inr}</small>}
              </div>
              <div className="field">
                <label>Sold per *</label>
                <SelectDropdown ariaLabel="Unit" value={form.unit} placeholder="Pick a unit…" options={unitOptions}
                  onChange={(value) => updateForm({ unit: value })} />
                {formErrors.unit && <small className="field-error">{formErrors.unit}</small>}
              </div>
            </div>
            {priceChanged && editing && (
              <p className="prod-price-change-note">
                The change from {priceText(editing.base_selling_price_inr)} to {priceText(form.base_selling_price_inr)} will be kept in the price history
                {isOwner ? '.' : ', and the Owner will be told.'}
              </p>
            )}
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>3</span> Specifications</h3>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="prod-size">Size</label>
                <input id="prod-size" className="input" value={form.default_dimensions} placeholder="e.g. 1200 × 600 × 900 mm"
                  onChange={(e) => updateForm({ default_dimensions: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="prod-load">Load capacity</label>
                <input id="prod-load" className="input" value={form.default_load_capacity} placeholder="e.g. 300 kg"
                  onChange={(e) => updateForm({ default_load_capacity: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="prod-finish">Finish</label>
                <input id="prod-finish" className="input" value={form.default_finish} placeholder="e.g. Powder coated, blue"
                  onChange={(e) => updateForm({ default_finish: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="prod-wheels">Wheels / mounting</label>
                <input id="prod-wheels" className="input" value={form.default_wheel_details} placeholder="e.g. 6 inch PU wheels, 2 with brakes"
                  onChange={(e) => updateForm({ default_wheel_details: e.target.value })} />
              </div>
            </div>
          </section>

          <section className="lead-form-section">
            <h3 className="lead-form-heading"><span>4</span> Photos</h3>
            <input
              ref={imagePicker}
              hidden
              type="file"
              multiple
              accept={PHOTO_TYPES.join(',')}
              onChange={(e) => {
                addPhotos(Array.from(e.target.files || []));
                e.target.value = '';
              }}
            />
            <div className="prod-photo-grid">
              {keptPhotos.map((img, i) => (
                <div key={img.id} className="prod-photo">
                  <img src={img.image} alt={`Photo ${i + 1}`} />
                  <button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => setRemoveIds((ids) => [...ids, img.id])}>
                    <X size={13} />
                  </button>
                </div>
              ))}
              {newPreviews.map((src, i) => (
                <div key={src} className="prod-photo is-new">
                  <img src={src} alt={`New photo ${i + 1}`} />
                  <button type="button" aria-label={`Remove new photo ${i + 1}`} onClick={() => setNewFiles((files) => files.filter((_, idx) => idx !== i))}>
                    <X size={13} />
                  </button>
                </div>
              ))}
              {photoCount < MAX_PHOTOS && (
                <button type="button" className="prod-photo-add" onClick={() => imagePicker.current?.click()}>
                  <ImagePlus size={18} aria-hidden="true" />
                  <span>Add photos</span>
                </button>
              )}
            </div>
            <small className="muted">
              {photoCount} of {MAX_PHOTOS} · JPG, PNG, WebP or GIF, up to 5 MB each. The first photo shows on the card.
              {removeIds.length > 0 && ` ${removeIds.length} will be removed when you save.`}
            </small>
            {formErrors.images && <small className="field-error">{formErrors.images}</small>}
          </section>

          {editing && (
            <label className="contact-check prod-active-check">
              <input type="checkbox" checked={form.is_active} onChange={(e) => updateForm({ is_active: e.target.checked })} />
              <span>Active — salespeople can pick it on new leads</span>
            </label>
          )}

          <div className="row-actions product-form-footer">
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save product' : 'Add product'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={manageOpen} onClose={() => { if (!manageBusy) setManageOpen(false); }} title="Product categories">
        <div className="prod-manage">
          <p className="muted prod-manage-intro">
            Salespeople can add a category from the product form. Here you can rename one (its products move with it)
            or retire it so it is no longer offered for new products.
          </p>
          {manageError && <small className="field-error">{manageError}</small>}
          <ul className="prod-manage-list">
            {allCategories.map((cat) => (
              <li key={cat.id} className={cat.is_active ? '' : 'is-retired'}>
                {renaming?.id === cat.id ? (
                  <form className="prod-new-category-row" onSubmit={(e) => { e.preventDefault(); void changeCategory(cat, { name: renaming.name }); }}>
                    <input className="input" autoFocus aria-label={`New name for ${cat.name}`} value={renaming.name}
                      onChange={(e) => setRenaming({ id: cat.id, name: e.target.value })} />
                    <button type="submit" className="btn btn-primary btn-sm" disabled={manageBusy}>Save</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRenaming(null)}>Cancel</button>
                  </form>
                ) : (
                  <>
                    <span className="prod-manage-name">
                      <strong>{cat.name}</strong>
                      <span className="muted">
                        {cat.product_count} product{cat.product_count === 1 ? '' : 's'}{cat.is_active ? '' : ' · retired'}
                      </span>
                    </span>
                    <span className="row-actions">
                      <button type="button" className="btn btn-secondary btn-sm" disabled={manageBusy}
                        onClick={() => setRenaming({ id: cat.id, name: cat.name })}>Rename</button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={manageBusy}
                        onClick={() => void changeCategory(cat, { is_active: !cat.is_active })}>
                        {cat.is_active ? 'Retire' : 'Bring back'}
                      </button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="row-actions product-form-footer">
            <button type="button" className="btn btn-secondary" onClick={() => setManageOpen(false)}>Close</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
