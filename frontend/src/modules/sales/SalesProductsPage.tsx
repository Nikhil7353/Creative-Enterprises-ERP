import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Edit2, ImageOff, ImagePlus, LayoutGrid, List, Package, Plus, Target } from 'lucide-react';
import { api } from '../../api/client';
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
  StatusBadge,
  ViewToggle,
  formatINR,
} from '../../components/ui';
import type { CompanyItem, ProductItem, UnitItem } from '../../types/erp';

const PRODUCT_CATEGORIES = [
  'Trolley',
  'Metal Rack',
  'Tool & Workstation',
  'Cylinder & Drum Cart',
  'Shoe Rack & Cabinet',
  'Pallet & Hydraulic',
  'Site Shed & Fabrication',
  'Custom Fabricated',
];

const emptyProduct = {
  code: '',
  name: '',
  category: 'Trolley',
  unit: '',
  default_dimensions: '',
  default_load_capacity: '',
  default_finish: '',
  default_wheel_details: '',
  base_selling_price_inr: '',
  description: '',
  imageFiles: [] as File[],
  is_active: true,
};

function ProductGallery({ product }: { product: ProductItem }) {
  const [position, setPosition] = useState(0);
  const preview = useRef<HTMLDialogElement>(null);
  const swiped = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const photos = product.images?.slice(0, 5) || [];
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
  const categoryRow = useRef<HTMLDivElement>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const row = categoryRow.current;
    if (!row) return;
    const update = () => setScrollEdges({
      left: row.scrollLeft > 1,
      right: row.scrollLeft + row.clientWidth < row.scrollWidth - 1,
    });
    const navigation = row.parentElement;
    if (!navigation) return;
    let idleTimer: number | undefined;
    const onScroll = () => {
      update();
      navigation.classList.add('is-scrolling');
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => navigation.classList.remove('is-scrolling'), 1000);
    };
    const resize = () => {
      const gap = parseFloat(getComputedStyle(row).columnGap);
      const count = row.children.length;
      const cardWidth = 155;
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
  }, []);

  function scrollCategories(direction: number) {
    const row = categoryRow.current;
    if (!row) return;
    const pageWidth = row.clientWidth + parseFloat(getComputedStyle(row).columnGap);
    row.scrollBy({ left: direction * pageWidth, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  const { showSuccess, showError } = useToast();
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [units, setUnits] = useState<UnitItem[]>([]);
  const [companies, setCompanies] = useState<CompanyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [viewMode, setViewMode] = useState<'GRID' | 'TABLE'>('GRID');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [search, setSearch] = useState('');

  const [selected, setSelected] = useState<ProductItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductItem | null>(null);
  const [form, setForm] = useState({ ...emptyProduct });
  const [saving, setSaving] = useState(false);
  const [imageError, setImageError] = useState('');

  const [leadProduct, setLeadProduct] = useState<ProductItem | null>(null);
  const [leadForm, setLeadForm] = useState({
    title: '',
    company: '',
    company_name: '',
    quantity: '1',
    source: 'Cold Call',
  });

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [prods, uns, comps] = await Promise.all([
        api.get<ProductItem[]>('/masters/products/'),
        api.get<UnitItem[]>('/masters/units/'),
        api.get<CompanyItem[]>('/masters/customers/'),
      ]);
      setProducts(prods);
      setUnits(uns);
      setCompanies(comps);
      if (selected) {
        setSelected(prods.find((p) => p.id === selected.id) || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load products.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  function openCreate() {
    setEditing(null);
    setImageError('');
    setForm({
      ...emptyProduct,
      unit: units[0] ? String(units[0].id) : '',
    });
    setModalOpen(true);
  }

  function openEdit(p: ProductItem) {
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
      base_selling_price_inr: p.base_selling_price_inr || '0.00',
      description: p.description || '',
      imageFiles: [],
      is_active: p.is_active,
    });
    setImageError('');
    setModalOpen(true);
  }

  function openQuickLead(p: ProductItem) {
    setLeadProduct(p);
    setLeadForm({
      title: `${p.name} Enquiry`,
      company: '',
      company_name: '',
      quantity: '5',
      source: 'Cold Call',
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (imageError) {
      showError(imageError);
      return;
    }
    setSaving(true);
    try {
      const payload = new FormData();
      payload.append('code', form.code.trim().toUpperCase());
      payload.append('name', form.name.trim());
      payload.append('category', form.category);
      payload.append('unit', String(Number(form.unit)));
      payload.append('default_dimensions', form.default_dimensions);
      payload.append('default_load_capacity', form.default_load_capacity);
      payload.append('default_finish', form.default_finish);
      payload.append('default_wheel_details', form.default_wheel_details);
      payload.append('base_selling_price_inr', Number(form.base_selling_price_inr || 0).toFixed(2));
      payload.append('description', form.description);
      payload.append('is_active', String(form.is_active));
      form.imageFiles.forEach((file) => payload.append('images', file));
      if (editing) {
        await api.patch(`/masters/products/${editing.id}/`, payload);
        showSuccess(`Product ${form.code.trim().toUpperCase()} updated.`);
      } else {
        await api.post('/masters/products/', payload);
        showSuccess(`Product ${form.code.trim().toUpperCase()} added to catalog.`);
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  }

  const imagePreviews = useMemo(
    () => form.imageFiles.map((file) => URL.createObjectURL(file)),
    [form.imageFiles],
  );

  useEffect(() => () => {
    imagePreviews.forEach((preview) => URL.revokeObjectURL(preview));
  }, [imagePreviews]);

  async function handleCreateQuickLead(e: React.FormEvent) {
    e.preventDefault();
    if (!leadProduct) return;
    setSaving(true);
    try {
      const comp = companies.find((c) => String(c.id) === leadForm.company);
      const qty = Number(leadForm.quantity || 1);
      const created = await api.post<{ lead_code: string }>('/sales/crm/leads/', {
        title: leadForm.title.trim(),
        company: comp ? comp.id : null,
        company_name: comp ? comp.name : leadForm.company_name.trim(),
        company_type: comp ? comp.company_type : 'Industrial',
        product: leadProduct.id,
        quantity: qty.toFixed(3),
        estimated_value_inr: (Number(leadProduct.base_selling_price_inr) * qty).toFixed(2),
        source: leadForm.source,
      });
      showSuccess(`Lead ${created.lead_code} created for ${leadProduct.code}.`);
      setLeadProduct(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to create lead.');
    } finally {
      setSaving(false);
    }
  }

  const filtered = products.filter((p) => {
    if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const hay = `${p.code} ${p.name} ${p.category} ${p.default_dimensions} ${p.default_finish} ${p.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div>
      <PageHeader
        title="Products & Fabrication Catalog"
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} />
            <span>Add Product</span>
          </button>
        }
      />

      {error && <ErrorBanner message={error} onRetry={loadData} />}

      <section className="category-navigation" aria-label="Filter by product category">
        <button type="button" className="category-arrow" disabled={!scrollEdges.left} aria-label="Scroll categories left" onClick={() => scrollCategories(-1)}><ChevronLeft size={18} /></button>
        <div className="catalog-categories" ref={categoryRow}>
        {['ALL', ...PRODUCT_CATEGORIES].map((category) => {
          const count = category === 'ALL' ? products.length : products.filter((p) => p.category === category).length;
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

      <FilterBar
        search={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search code, product name, specs..."
        filters={
          <SelectDropdown
            ariaLabel="Product category"
            icon={Package}
            value={categoryFilter}
            defaultValue="ALL"
            minWidth={220}
            onChange={setCategoryFilter}
            options={[
              { value: 'ALL', label: `All Categories (${products.length})` },
              ...PRODUCT_CATEGORIES.map((cat) => ({ value: cat, label: cat })),
            ]}
          />
        }
        rightSlot={
          <>
            <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{filtered.length} products</span>
            <ViewToggle
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'GRID', label: 'Catalog', icon: <LayoutGrid size={14} /> },
                { value: 'TABLE', label: 'Table', icon: <List size={14} /> },
              ]}
            />
          </>
        }
      />

      {loading ? (
        <LoadingState label="Loading product catalog..." />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No products found"
          description="Add a fabricated product or clear your search filter."
          action={
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Package size={15} />
              <span>Add Product</span>
            </button>
          }
        />
      ) : viewMode === 'GRID' ? (
        <div className="card-grid">
          {filtered.map((p) => (
            <div
              key={p.id}
              className="card"
              style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, cursor: 'pointer' }}
              onClick={() => setSelected(p)}
            >
              {p.images?.length ? <ProductGallery product={p} /> : (
                <div className="product-image-placeholder">
                  <ImageOff size={26} strokeWidth={1.5} aria-hidden="true" />
                  <span>No image</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span className="badge badge-blue">{p.category}</span>
                <StatusBadge status={p.is_active ? 'Active' : 'Inactive'} />
              </div>
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#1d4ed8' }}>{p.code}</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a', marginTop: 2 }}>{p.name}</div>
              </div>
              <div style={{ fontSize: 12, color: '#475569', display: 'grid', gap: 3 }}>
                <div><strong>Dimensions:</strong> {p.default_dimensions || '-'}</div>
                <div><strong>Load:</strong> {p.default_load_capacity || '-'}</div>
                <div><strong>Finish:</strong> {p.default_finish || '-'}</div>
              </div>
              <div
                style={{
                  marginTop: 'auto',
                  paddingTop: 10,
                  borderTop: '1px solid #f1f5f9',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="num" style={{ fontWeight: 700, fontSize: 15, color: '#0f172a' }}>
                  {formatINR(p.base_selling_price_inr)} <span className="muted" style={{ fontSize: 11 }}>/ {p.unit_code}</span>
                </div>
                <div className="row-actions">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openQuickLead(p)} title="Create Lead">
                    <Target size={13} />
                    <span>Lead</span>
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(p)}>
                    <Edit2 size={13} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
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
                <div>
                  <div style={{ fontWeight: 700, color: '#0f172a' }}>{p.code}</div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</div>
                </div>
              ),
            },
            { key: 'cat', header: 'Category', render: (p) => <span className="badge badge-blue">{p.category}</span> },
            {
              key: 'dims',
              header: 'Dimensions & Load',
              render: (p) => (
                <div style={{ fontSize: 12 }}>
                  <div>{p.default_dimensions || '-'}</div>
                  <div className="muted">Load: {p.default_load_capacity || '-'}</div>
                </div>
              ),
            },
            {
              key: 'finish',
              header: 'Finish & Wheels',
              render: (p) => (
                <div style={{ fontSize: 12 }}>
                  <div>{p.default_finish || '-'}</div>
                  <div className="muted">{p.default_wheel_details || '-'}</div>
                </div>
              ),
            },
            {
              key: 'price',
              header: 'Base Price',
              align: 'right',
              render: (p) => (
                <span className="num" style={{ fontWeight: 700 }}>
                  {formatINR(p.base_selling_price_inr)} / {p.unit_code}
                </span>
              ),
            },
            { key: 'status', header: 'Status', render: (p) => <StatusBadge status={p.is_active ? 'Active' : 'Inactive'} /> },
            {
              key: 'actions',
              header: 'Actions',
              render: (p) => (
                <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openQuickLead(p)}>
                    <Target size={13} />
                    <span>Lead</span>
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(p)}>
                    <Edit2 size={13} />
                  </button>
                </div>
              ),
            },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.code} — ${selected.name}` : ''}
        subtitle={selected?.category}
        badge={selected ? <StatusBadge status={selected.is_active ? 'Active' : 'Inactive'} /> : null}
        footer={
          selected ? (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEdit(selected)}>
                <Edit2 size={14} />
                <span>Edit Specs</span>
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => openQuickLead(selected)}>
                <Target size={14} />
                <span>Create Lead for Product</span>
              </button>
            </>
          ) : null
        }
      >
        {selected && (
          <>
            <ProductGallery key={selected.id} product={selected} />
            <div className="card" style={{ padding: 14 }}>
              <div className="muted" style={{ fontSize: 11, fontWeight: 600 }}>BASE SELLING PRICE</div>
              <div className="num" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
                {formatINR(selected.base_selling_price_inr)} <span className="muted" style={{ fontSize: 13 }}>/ {selected.unit_code}</span>
              </div>
            </div>
            <div className="card" style={{ padding: 14, display: 'grid', gap: 8, fontSize: 13 }}>
              <div style={{ fontWeight: 700 }}>Technical Specification</div>
              <div><span className="muted">Dimensions:</span> {selected.default_dimensions || '-'}</div>
              <div><span className="muted">Load Capacity:</span> {selected.default_load_capacity || '-'}</div>
              <div><span className="muted">Finish / Coating:</span> {selected.default_finish || '-'}</div>
              <div><span className="muted">Wheels / Mounting:</span> {selected.default_wheel_details || '-'}</div>
              <div><span className="muted">Description:</span> {selected.description || '-'}</div>
            </div>
          </>
        )}
      </DetailDrawer>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? `Edit ${editing.code}` : 'Add Product to Catalog'}>
        <form onSubmit={handleSave} style={{ display: 'grid', gap: 14 }}>
          <div className="form-grid">
            <div className="field">
              <label>Product Code *</label>
              <input className="input" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            </div>
            <div className="field">
              <label>Category *</label>
              <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {PRODUCT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Product Name *</label>
              <input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="field">
              <label>Unit *</label>
              <select className="select" required value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.code} — {u.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Base Selling Price (INR) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                className="input"
                value={form.base_selling_price_inr}
                onChange={(e) => setForm({ ...form, base_selling_price_inr: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Default Dimensions</label>
              <input className="input" value={form.default_dimensions} onChange={(e) => setForm({ ...form, default_dimensions: e.target.value })} />
            </div>
            <div className="field">
              <label>Load Capacity</label>
              <input className="input" value={form.default_load_capacity} onChange={(e) => setForm({ ...form, default_load_capacity: e.target.value })} />
            </div>
            <div className="field">
              <label>Finish / Coating</label>
              <input className="input" value={form.default_finish} onChange={(e) => setForm({ ...form, default_finish: e.target.value })} />
            </div>
          </div>

          <div className="field">
            <label>Wheel / Mounting Details</label>
            <input className="input" value={form.default_wheel_details} onChange={(e) => setForm({ ...form, default_wheel_details: e.target.value })} />
          </div>

          <div className="field">
            <label>Description</label>
            <textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>

            <div className="field">
              <label htmlFor="product-image-picker">Product Images</label>
              <input
                id="product-image-picker"
                ref={imagePicker}
                hidden
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  setImageError(files.length > 5 ? 'Select up to 5 images.' : '');
                  setForm({ ...form, imageFiles: files.slice(0, 5) });
                }}
              />
              <div className="product-upload">
                <button type="button" className="btn btn-secondary" aria-describedby="product-image-hint" onClick={() => imagePicker.current?.click()}>
                  <ImagePlus size={16} aria-hidden="true" /> Choose images
                </button>
                <span className="muted" role="status">{imageError || (form.imageFiles.length ? `${form.imageFiles.length} of 5 selected` : 'No new images selected')}</span>
              </div>
              <small id="product-image-hint" className="muted">Up to 5 images · JPG, PNG, WebP or GIF · 5 MB each.
                {Boolean(editing?.images.length) && ' Choosing new images replaces the current gallery.'}
              </small>
              {(imagePreviews.length > 0 || Boolean(editing?.images.length)) && (
                <div className="product-upload-previews">
                  {(imagePreviews.length > 0 ? imagePreviews : (editing?.images || []).map((image) => image.image)).map((src, index) => (
                    <img key={`${src}-${index}`} src={src} alt="Product preview" style={{ width: '100%', height: 72, objectFit: 'cover', borderRadius: 8, border: '1px solid #e2e8f0', background: '#f8fafc' }} />
                  ))}
                </div>
              )}
            </div>

          <div className="row-actions product-form-footer">
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving...' : editing ? 'Save Product' : 'Add Product'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(leadProduct)} onClose={() => setLeadProduct(null)} title={`Create Lead: ${leadProduct?.code || ''}`}>
        <form onSubmit={handleCreateQuickLead} style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            <label>Lead Title *</label>
            <input className="input" required value={leadForm.title} onChange={(e) => setLeadForm({ ...leadForm, title: e.target.value })} />
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Existing Company</label>
              <select className="select" value={leadForm.company} onChange={(e) => setLeadForm({ ...leadForm, company: e.target.value })}>
                <option value="">-- Prospect Name --</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.company_type})</option>
                ))}
              </select>
            </div>
            {!leadForm.company && (
              <div className="field">
                <label>Prospect Name</label>
                <input className="input" value={leadForm.company_name} onChange={(e) => setLeadForm({ ...leadForm, company_name: e.target.value })} />
              </div>
            )}
            <div className="field">
              <label>Quantity</label>
              <input
                type="number"
                min="1"
                className="input"
                value={leadForm.quantity}
                onChange={(e) => setLeadForm({ ...leadForm, quantity: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Source</label>
              <select className="select" value={leadForm.source} onChange={(e) => setLeadForm({ ...leadForm, source: e.target.value })}>
                <option value="Cold Call">Cold Call</option>
                <option value="Website">Website</option>
                <option value="IndiaMART">IndiaMART</option>
                <option value="Referral">Referral</option>
                <option value="Trade Show">Trade Show</option>
              </select>
            </div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setLeadProduct(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Creating...' : 'Create Lead'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
