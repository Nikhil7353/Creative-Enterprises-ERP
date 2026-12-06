import React, { useCallback, useEffect, useState } from 'react';
import { Edit2, Plus } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { EmptyState, ErrorBanner, LoadingState, Modal, PageHeader, formatINR, formatQty } from '../components/UI';

interface CustomerRow {
  id: number;
  code: string;
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  gstin: string;
  city: string;
  address: string;
}

interface VendorRow {
  id: number;
  code: string;
  name: string;
  contact_person: string;
  phone: string;
  email: string;
  gstin: string;
  city: string;
  lead_time_days: number;
}

interface ProductRow {
  id: number;
  code: string;
  name: string;
  category: string;
  unit: number;
  unit_code: string;
  default_dimensions: string;
  default_load_capacity: string;
  default_finish: string;
  default_wheel_details: string;
  base_selling_price_inr: string;
}

interface ItemRow {
  id: number;
  code: string;
  name: string;
  category: string;
  unit: number;
  unit_code: string;
  default_location: number;
  default_location_name: string;
  preferred_vendor: number | null;
  preferred_vendor_name: string;
  min_stock: string;
  reorder_qty: string;
  standard_cost_inr: string;
}

interface LocationRow {
  id: number;
  code: string;
  name: string;
  location_type: string;
  description: string;
}

interface UnitRow {
  id: number;
  code: string;
  name: string;
}

export function MastersPage() {
  const { hasRole } = useAuth();
  const { showSuccess, showError } = useToast();

  const [tab, setTab] = useState<'items' | 'products' | 'customers' | 'vendors' | 'locations'>('items');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<{
    customers: CustomerRow[];
    vendors: VendorRow[];
    products: ProductRow[];
    items: ItemRow[];
    locations: LocationRow[];
    units: UnitRow[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Modals
  const [vendorModal, setVendorModal] = useState<boolean>(false);
  const [editingVendorId, setEditingVendorId] = useState<number | null>(null);
  const [vendorForm, setVendorForm] = useState({
    code: '',
    name: '',
    contact_person: '',
    phone: '',
    email: '',
    gstin: '',
    city: 'Pune',
    lead_time_days: '3',
  });

  const [customerModal, setCustomerModal] = useState(false);
  const [customerForm, setCustomerForm] = useState({
    code: '',
    name: '',
    contact_person: '',
    phone: '',
    email: '',
    gstin: '',
    city: 'Pune',
    address: '',
  });

  const [productModal, setProductModal] = useState(false);
  const [productForm, setProductForm] = useState({
    code: '',
    name: '',
    category: 'Trolley',
    unit: '',
    default_dimensions: '',
    default_load_capacity: '',
    default_finish: '',
    default_wheel_details: '',
    base_selling_price_inr: '0.00',
  });

  const [itemModal, setItemModal] = useState(false);
  const [itemForm, setItemForm] = useState({
    code: '',
    name: '',
    category: 'Raw Steel',
    unit: '',
    default_location: '',
    preferred_vendor: '',
    min_stock: '0.000',
    reorder_qty: '0.000',
    standard_cost_inr: '0.00',
  });

  const [locModal, setLocModal] = useState(false);
  const [locForm, setLocForm] = useState({ code: '', name: '', location_type: 'STORES', description: '' });

  const loadMasters = useCallback(async () => {
    setError('');
    try {
      const [customers, vendors, products, items, locations, units] = await Promise.all([
        api.get<CustomerRow[]>('/masters/customers/'),
        api.get<VendorRow[]>('/masters/vendors/'),
        api.get<ProductRow[]>('/masters/products/'),
        api.get<ItemRow[]>('/masters/items/'),
        api.get<LocationRow[]>('/masters/locations/'),
        api.get<UnitRow[]>('/masters/units/'),
      ]);
      setData({ customers, vendors, products, items, locations, units });
      if (units[0]) {
        const nosUnit = units.find((u) => u.code === 'nos') || units[0];
        const kgUnit = units.find((u) => u.code === 'kg') || units[0];
        setProductForm((f) => ({ ...f, unit: f.unit || String(nosUnit.id) }));
        setItemForm((f) => ({ ...f, unit: f.unit || String(kgUnit.id) }));
      }
      const firstStore = locations.find((l) => l.location_type === 'STORES') || locations[0];
      if (firstStore) setItemForm((f) => ({ ...f, default_location: f.default_location || String(firstStore.id) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load master data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMasters();
  }, [loadMasters]);

  function openAddVendor() {
    const nextIdx = (data?.vendors.length || 0) + 1;
    setEditingVendorId(null);
    setVendorForm({
      code: `VND-${String(nextIdx).padStart(3, '0')}`,
      name: '',
      contact_person: '',
      phone: '',
      email: '',
      gstin: '',
      city: 'Pune',
      lead_time_days: '3',
    });
    setVendorModal(true);
  }

  function openEditVendor(v: VendorRow) {
    setEditingVendorId(v.id);
    setVendorForm({
      code: v.code,
      name: v.name,
      contact_person: v.contact_person,
      phone: v.phone,
      email: v.email || '',
      gstin: v.gstin || '',
      city: v.city,
      lead_time_days: String(v.lead_time_days),
    });
    setVendorModal(true);
  }

  async function saveVendor(e: React.FormEvent) {
    e.preventDefault();
    try {
      const payload = { ...vendorForm, lead_time_days: Number(vendorForm.lead_time_days || 3) };
      if (editingVendorId) {
        const updated = await api.patch<VendorRow>(`/masters/vendors/${editingVendorId}/`, payload);
        showSuccess(`Vendor ${updated.code} — ${updated.name} updated.`);
      } else {
        const created = await api.post<VendorRow>('/masters/vendors/', payload);
        showSuccess(`Vendor ${created.code} — ${created.name} created.`);
      }
      setVendorModal(false);
      loadMasters();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save vendor');
    }
  }

  async function saveCustomer(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await api.post<CustomerRow>('/masters/customers/', customerForm);
      showSuccess(`Customer ${created.code} — ${created.name} created.`);
      setCustomerModal(false);
      loadMasters();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save customer');
    }
  }

  async function saveProduct(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await api.post<ProductRow>('/masters/products/', {
        ...productForm,
        unit: Number(productForm.unit),
      });
      showSuccess(`Product ${created.code} — ${created.name} created.`);
      setProductModal(false);
      loadMasters();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save product');
    }
  }

  async function saveItem(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await api.post<ItemRow>('/masters/items/', {
        ...itemForm,
        unit: Number(itemForm.unit),
        default_location: Number(itemForm.default_location),
        preferred_vendor: itemForm.preferred_vendor ? Number(itemForm.preferred_vendor) : null,
      });
      showSuccess(`Item ${created.code} — ${created.name} created.`);
      setItemModal(false);
      loadMasters();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save item');
    }
  }

  async function saveLocation(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await api.post<LocationRow>('/masters/locations/', locForm);
      showSuccess(`Location ${created.code} — ${created.name} created.`);
      setLocModal(false);
      loadMasters();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save location');
    }
  }

  const q = search.trim().toLowerCase();
  const filterMatch = (parts: Array<string | number | null | undefined>) =>
    !q || parts.some((p) => String(p || '').toLowerCase().includes(q));

  return (
    <div>
      <PageHeader
        title="Company Lists (Customers, Vendors, Products &amp; Materials)"
        subtitle="Manage the standard customers, suppliers, products, raw materials, and store rooms used across the ERP."
        actions={
          <>
            {tab === 'vendors' && hasRole('Purchase') && (
              <button type="button" className="btn btn-primary" onClick={openAddVendor}>
                <Plus size={16} /> Add Vendor
              </button>
            )}
            {tab === 'customers' && hasRole('Sales') && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const nextIdx = (data?.customers.length || 0) + 1;
                  setCustomerForm({
                    code: `CUST-${String(nextIdx).padStart(3, '0')}`,
                    name: '',
                    contact_person: '',
                    phone: '',
                    email: '',
                    gstin: '',
                    city: 'Pune',
                    address: '',
                  });
                  setCustomerModal(true);
                }}
              >
                <Plus size={16} /> Add Customer
              </button>
            )}
            {tab === 'products' && hasRole('Sales') && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const nextIdx = (data?.products.length || 0) + 1;
                  setProductForm((f) => ({
                    ...f,
                    code: `PRD-${String(nextIdx).padStart(3, '0')}`,
                    name: '',
                    default_dimensions: '',
                    default_load_capacity: '',
                    default_finish: '',
                    default_wheel_details: '',
                    base_selling_price_inr: '0.00',
                  }));
                  setProductModal(true);
                }}
              >
                <Plus size={16} /> Add Product
              </button>
            )}
            {tab === 'items' && hasRole('Stores', 'Purchase') && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setItemForm((f) => ({ ...f, code: '', name: '', min_stock: '0.000', reorder_qty: '0.000', standard_cost_inr: '0.00' }));
                  setItemModal(true);
                }}
              >
                <Plus size={16} /> Add Item
              </button>
            )}
            {tab === 'locations' && hasRole('Stores') && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setLocForm({ code: '', name: '', location_type: 'STORES', description: '' });
                  setLocModal(true);
                }}
              >
                <Plus size={16} /> Add Store Location
              </button>
            )}
            <a href="http://127.0.0.1:8000/admin/" target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
              Open Django Admin
            </a>
          </>
        }
      />
      {error && <ErrorBanner message={error} onRetry={loadMasters} />}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 12 }}>
        <div className="erp-tabs" style={{ marginBottom: 0 }}>
          {(['items', 'products', 'customers', 'vendors', 'locations'] as const).map((t) => (
            <button key={t} type="button" className={`erp-tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
              {t.charAt(0).toUpperCase() + t.slice(1)} ({data ? data[t].length : 0})
            </button>
          ))}
        </div>
        <input
          type="search"
          className="input"
          style={{ width: 250 }}
          placeholder={`Filter ${tab}...`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {loading || !data ? (
        <LoadingState label="Loading master data..." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            {tab === 'items' && (
              <table className="erp-table">
                <thead><tr><th>Code</th><th>Material / Component</th><th>Category</th><th>Unit</th><th>Default Store</th><th>Preferred Vendor</th><th>Min Stock</th><th>Reorder Qty</th><th>Std Cost</th></tr></thead>
                <tbody>
                  {data.items.filter((i) => filterMatch([i.code, i.name, i.category, i.preferred_vendor_name])).map((i) => (
                    <tr key={i.id}>
                      <td style={{ fontWeight: 700 }}>{i.code}</td>
                      <td>{i.name}</td>
                      <td>{i.category}</td>
                      <td>{i.unit_code}</td>
                      <td>{i.default_location_name}</td>
                      <td>{i.preferred_vendor_name || '—'}</td>
                      <td className="num">{formatQty(i.min_stock, i.unit_code)}</td>
                      <td className="num">{formatQty(i.reorder_qty, i.unit_code)}</td>
                      <td className="num">{formatINR(i.standard_cost_inr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === 'products' && (
              <table className="erp-table">
                <thead><tr><th>Code</th><th>Product</th><th>Category</th><th>Dimensions</th><th>Load</th><th>Finish &amp; Wheels</th><th>Base Price</th></tr></thead>
                <tbody>
                  {data.products.filter((p) => filterMatch([p.code, p.name, p.category])).map((p) => (
                    <tr key={p.id}>
                      <td style={{ fontWeight: 700 }}>{p.code}</td>
                      <td>{p.name}</td>
                      <td>{p.category}</td>
                      <td>{p.default_dimensions}</td>
                      <td>{p.default_load_capacity}</td>
                      <td style={{ fontSize: 12 }}>{p.default_finish} · {p.default_wheel_details}</td>
                      <td className="num">{formatINR(p.base_selling_price_inr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === 'customers' && (
              <table className="erp-table">
                <thead><tr><th>Code</th><th>Customer</th><th>Contact</th><th>Phone</th><th>City</th><th>GSTIN</th></tr></thead>
                <tbody>
                  {data.customers.filter((c) => filterMatch([c.code, c.name, c.contact_person, c.city])).map((c) => (
                    <tr key={c.id}><td style={{ fontWeight: 700 }}>{c.code}</td><td>{c.name}</td><td>{c.contact_person}</td><td>{c.phone}</td><td>{c.city}</td><td className="num">{c.gstin}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {tab === 'vendors' && (
              data.vendors.length === 0 ? (
                <div className="card-body"><EmptyState title="No vendors yet" description="Add suppliers for steel, mesh, castors and coating." /></div>
              ) : (
                <table className="erp-table">
                  <thead><tr><th>Code</th><th>Vendor</th><th>Contact</th><th>Phone</th><th>Email</th><th>City</th><th>Lead Time</th><th></th></tr></thead>
                  <tbody>
                    {data.vendors.filter((v) => filterMatch([v.code, v.name, v.contact_person, v.city])).map((v) => (
                      <tr key={v.id}>
                        <td style={{ fontWeight: 700 }}>{v.code}</td>
                        <td style={{ fontWeight: 600 }}>{v.name}</td>
                        <td>{v.contact_person || '—'}</td>
                        <td>{v.phone || '—'}</td>
                        <td>{v.email || '—'}</td>
                        <td>{v.city}</td>
                        <td className="num">{v.lead_time_days} days</td>
                        <td>
                          {hasRole('Purchase') && (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => openEditVendor(v)}>
                              <Edit2 size={13} /> Edit
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
            {tab === 'locations' && (
              <table className="erp-table">
                <thead><tr><th>Code</th><th>Location Name</th><th>Type</th></tr></thead>
                <tbody>
                  {data.locations.filter((l) => filterMatch([l.code, l.name, l.location_type])).map((l) => (
                    <tr key={l.id}><td style={{ fontWeight: 700 }}>{l.code}</td><td>{l.name}</td><td>{l.location_type}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Modal: Add / Edit Vendor */}
      <Modal open={vendorModal} onClose={() => setVendorModal(false)} title={editingVendorId ? 'Edit Vendor' : 'Add New Vendor'}>
        <form onSubmit={saveVendor} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field"><label>Vendor Code</label><input className="input" value={vendorForm.code} onChange={(e) => setVendorForm({ ...vendorForm, code: e.target.value })} required /></div>
            <div className="field"><label>Vendor Name</label><input className="input" value={vendorForm.name} onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })} required /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Contact Person</label><input className="input" value={vendorForm.contact_person} onChange={(e) => setVendorForm({ ...vendorForm, contact_person: e.target.value })} /></div>
            <div className="field"><label>Phone</label><input className="input" value={vendorForm.phone} onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })} /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Email</label><input type="email" className="input" value={vendorForm.email} onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })} /></div>
            <div className="field"><label>GSTIN</label><input className="input" value={vendorForm.gstin} onChange={(e) => setVendorForm({ ...vendorForm, gstin: e.target.value })} /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>City</label><input className="input" value={vendorForm.city} onChange={(e) => setVendorForm({ ...vendorForm, city: e.target.value })} /></div>
            <div className="field"><label>Lead Time (Days)</label><input type="number" min="0" className="input" value={vendorForm.lead_time_days} onChange={(e) => setVendorForm({ ...vendorForm, lead_time_days: e.target.value })} required /></div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setVendorModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">{editingVendorId ? 'Save Vendor' : 'Create Vendor'}</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add Customer */}
      <Modal open={customerModal} onClose={() => setCustomerModal(false)} title="Add New Customer">
        <form onSubmit={saveCustomer} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field"><label>Customer Code</label><input className="input" value={customerForm.code} onChange={(e) => setCustomerForm({ ...customerForm, code: e.target.value })} required /></div>
            <div className="field"><label>Customer Name</label><input className="input" value={customerForm.name} onChange={(e) => setCustomerForm({ ...customerForm, name: e.target.value })} required /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Contact Person</label><input className="input" value={customerForm.contact_person} onChange={(e) => setCustomerForm({ ...customerForm, contact_person: e.target.value })} /></div>
            <div className="field"><label>Phone</label><input className="input" value={customerForm.phone} onChange={(e) => setCustomerForm({ ...customerForm, phone: e.target.value })} /></div>
            <div className="field"><label>City</label><input className="input" value={customerForm.city} onChange={(e) => setCustomerForm({ ...customerForm, city: e.target.value })} /></div>
            <div className="field"><label>GSTIN</label><input className="input" value={customerForm.gstin} onChange={(e) => setCustomerForm({ ...customerForm, gstin: e.target.value })} /></div>
          </div>
          <div className="field"><label>Address</label><input className="input" value={customerForm.address} onChange={(e) => setCustomerForm({ ...customerForm, address: e.target.value })} /></div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setCustomerModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Customer</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add Product */}
      <Modal open={productModal} onClose={() => setProductModal(false)} title="Add Standard Product">
        <form onSubmit={saveProduct} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field"><label>Product Code</label><input className="input" value={productForm.code} onChange={(e) => setProductForm({ ...productForm, code: e.target.value })} required /></div>
            <div className="field"><label>Product Name</label><input className="input" value={productForm.name} onChange={(e) => setProductForm({ ...productForm, name: e.target.value })} required /></div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Category</label>
              <select className="select" value={productForm.category} onChange={(e) => setProductForm({ ...productForm, category: e.target.value })}>
                <option value="Trolley">Industrial Trolley</option>
                <option value="Metal Rack">Metal Rack</option>
                <option value="Tool & Workstation">Tool Trolley / Workstation</option>
                <option value="Cylinder & Drum Cart">Cylinder / Drum Handling Cart</option>
                <option value="Shoe Rack & Cabinet">Shoe Rack / Locker / Cabinet</option>
                <option value="Pallet & Hydraulic">Pallet / Hand Pallet Truck</option>
                <option value="Site Shed & Fabrication">Industrial Shed / Site Fabrication</option>
                <option value="Custom Fabricated">Custom Fabricated Product</option>
              </select>
            </div>
            <div className="field">
              <label>Unit</label>
              <select className="select" value={productForm.unit} onChange={(e) => setProductForm({ ...productForm, unit: e.target.value })}>
                {data?.units.map((u) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}
              </select>
            </div>
            <div className="field"><label>Base Price (INR)</label><input type="number" step="0.01" className="input" value={productForm.base_selling_price_inr} onChange={(e) => setProductForm({ ...productForm, base_selling_price_inr: e.target.value })} /></div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Dimensions</label><input className="input" value={productForm.default_dimensions} onChange={(e) => setProductForm({ ...productForm, default_dimensions: e.target.value })} /></div>
            <div className="field"><label>Load Capacity</label><input className="input" value={productForm.default_load_capacity} onChange={(e) => setProductForm({ ...productForm, default_load_capacity: e.target.value })} /></div>
            <div className="field"><label>Finish</label><input className="input" value={productForm.default_finish} onChange={(e) => setProductForm({ ...productForm, default_finish: e.target.value })} /></div>
            <div className="field"><label>Wheel Details</label><input className="input" value={productForm.default_wheel_details} onChange={(e) => setProductForm({ ...productForm, default_wheel_details: e.target.value })} /></div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setProductModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Product</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add Item */}
      <Modal open={itemModal} onClose={() => setItemModal(false)} title="Add Material / Component Item">
        <form onSubmit={saveItem} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field"><label>Item Code</label><input className="input" value={itemForm.code} onChange={(e) => setItemForm({ ...itemForm, code: e.target.value })} required /></div>
            <div className="field"><label>Item Name</label><input className="input" value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} required /></div>
          </div>
          <div className="form-grid">
            <div className="field">
              <label>Category</label>
              <select className="select" value={itemForm.category} onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })}>
                <option value="Raw Steel">Raw Steel</option>
                <option value="Wire Mesh & Sheet">Wire Mesh &amp; Sheet</option>
                <option value="Castors & Wheels">Castors &amp; Wheels</option>
                <option value="Consumables & Coating">Consumables &amp; Coating</option>
                <option value="Fasteners & Hardware">Fasteners &amp; Hardware</option>
              </select>
            </div>
            <div className="field">
              <label>Unit</label>
              <select className="select" value={itemForm.unit} onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}>
                {data?.units.map((u) => <option key={u.id} value={u.id}>{u.code} — {u.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Default Store Location</label>
              <select className="select" value={itemForm.default_location} onChange={(e) => setItemForm({ ...itemForm, default_location: e.target.value })}>
                {data?.locations.filter((l) => l.location_type === 'STORES').map((l) => <option key={l.id} value={l.id}>{l.code} — {l.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Preferred Vendor</label>
              <select className="select" value={itemForm.preferred_vendor} onChange={(e) => setItemForm({ ...itemForm, preferred_vendor: e.target.value })}>
                <option value="">None</option>
                {data?.vendors.map((v) => <option key={v.id} value={v.id}>{v.code} — {v.name}</option>)}
              </select>
            </div>
          </div>
          <div className="form-grid">
            <div className="field"><label>Min Stock</label><input type="number" step="0.001" min="0" className="input" value={itemForm.min_stock} onChange={(e) => setItemForm({ ...itemForm, min_stock: e.target.value })} /></div>
            <div className="field"><label>Reorder Qty</label><input type="number" step="0.001" min="0" className="input" value={itemForm.reorder_qty} onChange={(e) => setItemForm({ ...itemForm, reorder_qty: e.target.value })} /></div>
            <div className="field"><label>Standard Cost (INR)</label><input type="number" step="0.01" min="0" className="input" value={itemForm.standard_cost_inr} onChange={(e) => setItemForm({ ...itemForm, standard_cost_inr: e.target.value })} /></div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setItemModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Item</button>
          </div>
        </form>
      </Modal>

      {/* Modal: Add Location */}
      <Modal open={locModal} onClose={() => setLocModal(false)} title="Add Store Location">
        <form onSubmit={saveLocation} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field"><label>Location Code</label><input className="input" value={locForm.code} onChange={(e) => setLocForm({ ...locForm, code: e.target.value })} required /></div>
            <div className="field"><label>Location Name</label><input className="input" value={locForm.name} onChange={(e) => setLocForm({ ...locForm, name: e.target.value })} required /></div>
            <div className="field">
              <label>Location Type</label>
              <select className="select" value={locForm.location_type} onChange={(e) => setLocForm({ ...locForm, location_type: e.target.value })}>
                <option value="STORES">Raw Material / Hardware Store</option>
                <option value="WIP_FLOOR">Shop Floor WIP</option>
                <option value="FINISHED_GOODS">Finished Goods / Dispatch Bay</option>
              </select>
            </div>
          </div>
          <div className="row-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setLocModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create Location</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
