const STORAGE_KEY = 'iki-sewa-preview-v1';
const ROLE_INFO = {
  admin: { label: 'Admin', initials: 'AD' },
  finance: { label: 'Finance', initials: 'FI' },
  ceo: { label: 'CEO', initials: 'CE' }
};
const supabaseConfig = window.IKI_SUPABASE_CONFIG;
const supabaseClient = window.supabase?.createClient && supabaseConfig?.url && supabaseConfig?.publishableKey
  ? window.supabase.createClient(supabaseConfig.url, supabaseConfig.publishableKey)
  : null;

const makeProduct = (id, name, owner, price, stock, vendorRate = 0, options = {}) => ({
  id, name, owner, price, stock, vendorRate,
  category: options.category || 'Peralatan',
  priceReview: Boolean(options.priceReview),
  note: options.note || ''
});

const normalizeProductName = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const canonicalProductName = name => {
  const key = normalizeProductName(name);
  if (['pangrill', 'panngril', 'panngrill', 'grillpan'].includes(key)) return 'pangrill';
  if (['rolkabel15m', 'rollkabel15m'].includes(key)) return 'rollkabel15m';
  return key;
};
const CATALOG_DEFAULTS_VERSION = 2;

function ensureCatalogDefaults(targetState) {
  if (Number(targetState.catalogDefaultsVersion) >= CATALOG_DEFAULTS_VERSION) return false;
  let changed = false;
  const requiredProducts = [
    { name: 'Meja Lipat', price: 30000 },
    { name: 'Tripod', price: 40000 },
    { name: 'Pan Grill', price: 15000 },
    { name: 'Tikar', price: 17000 },
    { name: 'Roll Kabel 15M', price: 20000 },
    { name: 'Pointer', price: 16000 }
  ];
  requiredProducts.forEach((required, index) => {
    let matches = targetState.products.filter(item => canonicalProductName(item.name) === canonicalProductName(required.name));
    if (!matches.some(item => String(item.owner).trim().toLowerCase() === 'iki sewa')) {
      targetState.products.push(makeProduct(`iki-default-${index + 1}`, required.name, 'IKI SEWA', required.price, null));
      changed = true;
      matches = targetState.products.filter(item => canonicalProductName(item.name) === canonicalProductName(required.name));
    }
    matches.forEach(product => {
      if (Number(product.price) !== required.price) {
        product.price = required.price;
        changed = true;
      }
      if (product.priceReview) {
        product.priceReview = false;
        changed = true;
      }
    });
  });

  const diazProducts = [
    { name: 'Meja Lipat', stock: 1, price: 30000, vendorRate: 0 },
    { name: 'Jas L', stock: 2, price: 45000, vendorRate: 20000 },
    { name: 'Jas M', stock: 1, price: 45000, vendorRate: 20000 }
  ];
  if (!targetState.vendors.some(vendor => String(vendor).trim().toLowerCase() === 'diaz')) {
    targetState.vendors.push('Diaz');
    changed = true;
  }
  diazProducts.forEach((required, index) => {
    let product = targetState.products.find(item => String(item.owner).trim().toLowerCase() === 'diaz'
      && canonicalProductName(item.name) === canonicalProductName(required.name));
    if (!product) {
      product = makeProduct(`diaz-default-${index + 1}`, required.name, 'Diaz', required.price, required.stock, required.vendorRate);
      targetState.products.push(product);
      changed = true;
    } else {
      if (Number(product.stock) !== required.stock) {
        product.stock = required.stock;
        changed = true;
      }
      if (product.price == null) {
        product.price = required.price;
        changed = true;
      }
      if (!Number(product.vendorRate) && required.vendorRate) {
        product.vendorRate = required.vendorRate;
        changed = true;
      }
      if (product.priceReview) {
        product.priceReview = false;
        changed = true;
      }
    }
  });
  targetState.catalogDefaultsVersion = CATALOG_DEFAULTS_VERSION;
  changed = true;
  return changed;
}

const seedState = {
  products: [],
  vendors: [],
  orders: [],
  expenses: [],
  settlements: [],
  teamTargets: {}
};

const navByRole = {
  admin: [
    ['dashboard', 'Ringkasan', '▦'],
    ['orders', 'Penyewaan', '▤'],
    ['returns', 'Pengembalian', '↩'],
    ['customers', 'Pelanggan', '♙'],
    ['equipment', 'Data Alat', '▣'],
    ['users', 'Pengguna', '♙']
  ],
  finance: [
    ['dashboard', 'Ringkasan', '▦'],
    ['orders', 'Penyewaan', '▤'],
    ['finance', 'Keuangan', 'Rp'],
    ['equipment', 'Data Alat', '▣'],
    ['reports', 'Laporan', '▥']
  ],
  ceo: [
    ['dashboard', 'Ringkasan', '▦'],
    ['finance', 'Keuangan', 'Rp'],
    ['equipment', 'Data Alat', '▣'],
    ['reports', 'Laporan', '▥'],
    ['performance', 'Kinerja Tim', '◉']
  ]
};

const fmt = new Intl.NumberFormat('id-ID');
const rupiah = value => value == null ? 'Belum diatur' : `Rp${fmt.format(Number(value) || 0)}`;
const todayISO = () => new Date().toISOString().slice(0, 10);
const dateLabel = value => {
  if (!value) return '—';
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${value}T00:00:00`));
};
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const vendorPeriodic = owner => ['Pak Fahmi', 'Mas Bayu'].includes(owner);

let state;
let currentRole = '';
let currentUser = null;
let cloudRevision = null;
let currentView = 'dashboard';

function loadState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  let parsed;
  try {
    parsed = JSON.parse(saved);
  } catch {
    throw new Error('Data lokal tidak dapat dibaca. Ekspor atau pulihkan data sebelum mencoba migrasi lagi.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Format data lokal tidak valid. Migrasi dibatalkan agar data tidak tertimpa.');
  }
  return migrateCustomerData(parsed);
}

function migrateCustomerData(data) {
  const loaded = { ...structuredClone(seedState), ...data };
  if (!Array.isArray(loaded.orders) || !Array.isArray(loaded.products)) {
    throw new Error('Struktur data lokal tidak lengkap. Migrasi dibatalkan agar data tidak tertimpa.');
  }
  if (!Array.isArray(loaded.customers)) loaded.customers = [];
  loaded.orders.forEach(order => {
    let customer = loaded.customers.find(item => item.id === order.customerId);
    if (!customer) {
      const phone = normalizePhone(order.phone);
      customer = loaded.customers.find(item => phone.length >= 8 && normalizePhone(item.phone) === phone)
        || loaded.customers.find(item => item.name.toLowerCase() === String(order.customer || '').toLowerCase());
    }
    if (!customer && order.customer) {
      customer = { id: `CUS-${order.id}`, name: order.customer, phone: order.phone || '' };
      loaded.customers.push(customer);
    }
    if (customer) order.customerId = customer.id;
  });
  return loaded;
}

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function upsertCustomer(name, phone) {
  const normalized = normalizePhone(phone);
  let customer = state.customers.find(item => normalized.length >= 8 && normalizePhone(item.phone) === normalized);
  if (!customer) {
    customer = { id: `CUS-${Date.now()}`, name, phone };
    state.customers.push(customer);
  } else {
    customer.name = name;
    customer.phone = phone;
  }
  return customer;
}

async function saveState() {
  if (!supabaseClient || cloudRevision == null) throw new Error('Database cloud belum siap. Muat ulang dan masuk kembali.');
  const { data, error } = await supabaseClient.rpc('iki_save_workspace', {
    p_payload: state,
    p_expected_revision: cloudRevision
  });
  if (error) throw new Error(error.message);
  cloudRevision = Number(data);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function toast(message) {
  const root = document.getElementById('toastRoot');
  const item = document.createElement('div');
  item.className = 'toast';
  item.textContent = message;
  root.appendChild(item);
  window.setTimeout(() => item.remove(), 3000);
}

function statusPill(label, kind = 'blue') {
  return `<span class="status-pill status-${kind}">${escapeHtml(label)}</span>`;
}

function pageHeading(title, subtitle, actions = '') {
  return `<div class="page-heading"><div><h1>${title}</h1><p>${subtitle}</p></div><div class="heading-actions">${actions}</div></div>`;
}

function statCard(label, value, icon, foot, trend = '') {
  return `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-symbol">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${trend ? `<b class="${trend.startsWith('-') ? 'trend-down' : 'trend-up'}">${trend}</b>` : ''}<span>${foot}</span></div></article>`;
}

function renderNav() {
  const nav = document.getElementById('mainNav');
  nav.innerHTML = navByRole[currentRole].map(([key, label, icon]) => `
    <button class="nav-item ${key === currentView ? 'active' : ''}" data-view="${key}">
      <span class="nav-icon">${icon}</span><span>${label}</span>
      ${key === 'returns' && state.orders.some(order => !order.returned && order.status !== 'pending') ? '<span class="nav-count">2</span>' : ''}
    </button>`).join('');
  nav.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.view)));
}

function navigate(view) {
  if (!navByRole[currentRole]?.some(item => item[0] === view)) {
    toast('Peran Anda tidak memiliki akses ke halaman tersebut.');
    return;
  }
  currentView = view;
  renderNav();
  renderPage();
}

function initSession() {
  const loginScreen = document.getElementById('loginScreen');
  const appShell = document.getElementById('appShell');
  if (!currentRole || !ROLE_INFO[currentRole] || !state) {
    loginScreen.classList.remove('is-hidden');
    appShell.classList.add('is-hidden');
    return;
  }
  loginScreen.classList.add('is-hidden');
  appShell.classList.remove('is-hidden');
  const user = { ...ROLE_INFO[currentRole], name: currentUser?.display_name || currentUser?.email || ROLE_INFO[currentRole].label };
  document.getElementById('profileName').textContent = user.name;
  document.getElementById('profileRole').textContent = user.label;
  document.getElementById('avatarInitials').textContent = user.initials;
  document.getElementById('todayText').textContent = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
  if (!navByRole[currentRole].some(item => item[0] === currentView)) currentView = 'dashboard';
  renderNav();
  renderPage();
}

function showLoginError(message) {
  const error = document.getElementById('loginError');
  if (error) error.textContent = message || '';
}

function emptyWorkspaceState() {
  return {
    ...structuredClone(seedState),
    orders: [],
    customers: [],
    expenses: [],
    settlements: []
  };
}

async function loadWorkspace(session) {
  const { data: member, error: memberError } = await supabaseClient
    .from('iki_team_roles')
    .select('role, display_name')
    .eq('user_id', session.user.id)
    .maybeSingle();
  if (memberError) throw new Error(`Gagal membaca hak akses: ${memberError.message}`);
  if (!member || !ROLE_INFO[member.role]) throw new Error('Akun ini belum diberi peran oleh Admin. Hubungi pemilik sistem.');

  currentUser = { ...member, email: session.user.email };
  currentRole = member.role;
  const { data: workspace, error: workspaceError } = await supabaseClient
    .from('iki_workspace')
    .select('payload, revision')
    .eq('id', 'main')
    .maybeSingle();
  if (workspaceError) throw new Error(`Gagal memuat data bersama: ${workspaceError.message}`);

  if (!workspace) {
    if (currentRole !== 'admin') throw new Error('Data bersama belum dibuat. Minta Admin masuk lebih dahulu.');
    const savedLocally = localStorage.getItem(STORAGE_KEY);
    state = migrateCustomerData(savedLocally ? loadState() : emptyWorkspaceState());
    ensureCatalogDefaults(state);
    const { data: createdWorkspace, error: createError } = await supabaseClient
      .from('iki_workspace')
      .insert({ id: 'main', payload: state, revision: 1 })
      .select('revision')
      .single();
    if (createError) {
      if (createError.code !== '23505') throw new Error(`Gagal memindahkan data lokal: ${createError.message}`);
      const { data: existingWorkspace, error: retryError } = await supabaseClient
        .from('iki_workspace')
        .select('payload, revision')
        .eq('id', 'main')
        .single();
      if (retryError) throw new Error(`Gagal memuat data bersama: ${retryError.message}`);
      state = migrateCustomerData({ ...structuredClone(seedState), ...existingWorkspace.payload });
      cloudRevision = Number(existingWorkspace.revision);
      if (ensureCatalogDefaults(state)) await saveState();
    } else {
      cloudRevision = Number(createdWorkspace.revision);
    }
  } else {
    state = migrateCustomerData({ ...structuredClone(seedState), ...workspace.payload });
    cloudRevision = Number(workspace.revision);
    if (ensureCatalogDefaults(state) && ['admin', 'finance'].includes(currentRole)) await saveState();
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  initSession();
  startCloudRefresh();
}

let cloudRefreshTimer;

async function refreshWorkspace() {
  if (!currentRole || document.getElementById('modalRoot').childElementCount) return;
  const { data: workspace, error } = await supabaseClient
    .from('iki_workspace')
    .select('payload, revision')
    .eq('id', 'main')
    .maybeSingle();
  if (error) {
    toast(`Sinkronisasi gagal: ${error.message}`);
    return;
  }
  if (workspace && Number(workspace.revision) > cloudRevision) {
    state = migrateCustomerData({ ...structuredClone(seedState), ...workspace.payload });
    cloudRevision = Number(workspace.revision);
    const catalogChanged = ensureCatalogDefaults(state);
    if (catalogChanged && ['admin', 'finance'].includes(currentRole)) {
      try {
        await saveState();
      } catch (saveError) {
        toast(`Pembaruan katalog gagal disimpan: ${saveError.message}`);
        return;
      }
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    renderNav();
    renderPage();
    toast('Data terbaru dari tim sudah dimuat.');
  }
}

function startCloudRefresh() {
  window.clearInterval(cloudRefreshTimer);
  cloudRefreshTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible') refreshWorkspace();
  }, 20000);
  window.removeEventListener('focus', refreshWorkspace);
  window.addEventListener('focus', refreshWorkspace);
}

function renderPage() {
  if (!navByRole[currentRole]?.some(item => item[0] === currentView)) currentView = 'dashboard';
  const labels = {
    dashboard: 'Ringkasan', orders: 'Transaksi Penyewaan', returns: 'Pengembalian', customers: 'Data Pelanggan',
    equipment: 'Data Alat', finance: 'Keuangan', reports: 'Laporan',
    performance: 'Kinerja Tim', users: 'Pengguna'
  };
  document.getElementById('pageCrumb').textContent = labels[currentView] || 'Ringkasan';
  const page = document.getElementById('pageContent');
  const views = {
    dashboard: renderDashboard, orders: renderOrders, returns: renderReturns, customers: renderCustomers,
    equipment: renderEquipment, finance: renderFinance, reports: renderReports,
    performance: renderPerformance, users: renderUsers
  };
  page.innerHTML = (views[currentView] || renderDashboard)();
  bindPageEvents();
}

function getCustomerReceipts(order) {
  if (Array.isArray(order.payments)) return order.payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  return Number(order.customerPaid ?? order.dpPaid ?? 0);
}

function getCustomerPayments(order) {
  if (Array.isArray(order.payments)) return order.payments;
  const amount = Number(order.customerPaid ?? order.dpPaid ?? 0);
  return amount > 0 ? [{ date: order.orderDate, amount }] : [];
}

function getPenaltyAmount(order) {
  return (Number(order.lateFee) || 0) + (Number(order.damageFee) || 0);
}

function getPenaltyReceipts(order) {
  return getCustomerPayments(order)
    .filter(payment => payment.type === 'Denda')
    .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
}

function getRentalReceipts(order) {
  return Math.max(0, getCustomerReceipts(order) - getPenaltyReceipts(order));
}

function hasRecordedRentalPayment(order) {
  return getRentalReceipts(order) > 0;
}

function getPenaltyBalance(order) {
  return Math.max(0, getPenaltyAmount(order) - getPenaltyReceipts(order));
}

function getOrderBalance(order) {
  return Math.max(0, getOrderSale(order) + getPenaltyAmount(order) - getCustomerReceipts(order));
}

function vendorAmount(order) {
  return (order.items || []).reduce((sum, item) => sum + (item.owner !== 'IKI SEWA' ? (Number(item.vendorRate) || 0) * (Number(item.qty) || 1) : 0), 0);
}

function pendingVendorAmount(order) {
  return (order.items || []).reduce((sum, item) => {
    const paid = item.vendorPaid ?? (item.owner === 'IKI SEWA' || order.vendorPaid);
    return sum + (item.owner !== 'IKI SEWA' && !paid ? (Number(item.vendorRate) || 0) * (Number(item.qty) || 1) : 0);
  }, 0);
}

function getOrderSale(order) {
  return Number(order.total) || (order.items || []).reduce((sum, item) => sum + (Number(item.rentPrice) || 0) * (Number(item.qty) || 1), 0);
}

function getReservedProductQty(productId, startDate, endDate) {
  if (!startDate || !endDate) return 0;
  return state.orders
    .filter(order => order.status !== 'cancelled' && !order.returned
      && order.startDate <= endDate && order.endDate >= startDate)
    .reduce((sum, order) => sum + order.items
      .filter(item => item.productId === productId)
      .reduce((quantity, item) => quantity + Number(item.qty || 0), 0), 0);
}

function getLatestPeriod() {
  const now = new Date();
  const start = now.getDate() >= 11
    ? new Date(now.getFullYear(), now.getMonth(), 11)
    : new Date(now.getFullYear(), now.getMonth() - 1, 11);
  const end = now.getDate() >= 11
    ? new Date(now.getFullYear(), now.getMonth() + 1, 10)
    : new Date(now.getFullYear(), now.getMonth(), 10);
  return { start, end };
}

function getYearSeries(year) {
  const sales = Array(12).fill(0);
  const cashIn = Array(12).fill(0);
  const cashOut = Array(12).fill(0);
  state.orders.filter(order => order.status !== 'cancelled').forEach(order => {
    const orderDate = new Date(`${order.orderDate}T00:00:00`);
    if (orderDate.getFullYear() === year) sales[orderDate.getMonth()] += getOrderSale(order);
    getCustomerPayments(order).forEach(payment => {
      if (!payment.date) return;
      const date = new Date(`${payment.date}T00:00:00`);
      if (date.getFullYear() === year) cashIn[date.getMonth()] += Number(payment.amount) || 0;
    });
    (order.items || []).forEach(item => {
      const isPaid = item.vendorPaid ?? Boolean(order.vendorPaid);
      if (!isPaid || item.owner === 'IKI SEWA') return;
      const dateValue = item.vendorPaidAt || order.vendorPaidAt || order.orderDate;
      const date = new Date(`${dateValue}T00:00:00`);
      if (date.getFullYear() === year) cashOut[date.getMonth()] += (Number(item.vendorRate) || 0) * (Number(item.qty) || 1);
    });
  });
  state.expenses.filter(expense => expense.paid).forEach(expense => {
    const date = new Date(`${expense.date}T00:00:00`);
    if (date.getFullYear() === year) cashOut[date.getMonth()] += Number(expense.amount) || 0;
  });
  return { sales, cashIn, cashOut };
}

function getDailySeries(year, month) {
  const sales = Array(6).fill(0);
  const cashIn = Array(6).fill(0);
  const outflow = Array(6).fill(0);
  const bucket = dateString => {
    const date = new Date(`${dateString}T00:00:00`);
    if (date.getFullYear() !== year || date.getMonth() !== month) return -1;
    return Math.min(5, Math.floor((date.getDate() - 1) / 5));
  };
  state.orders.filter(order => order.status !== 'cancelled').forEach(order => {
    const index = bucket(order.orderDate);
    if (index >= 0) sales[index] += getOrderSale(order);
    getCustomerPayments(order).forEach(payment => {
      const paymentIndex = bucket(payment.date);
      if (paymentIndex >= 0) cashIn[paymentIndex] += Number(payment.amount) || 0;
    });
    (order.items || []).forEach(item => {
      const isPaid = item.vendorPaid ?? Boolean(order.vendorPaid);
      if (!isPaid || item.owner === 'IKI SEWA') return;
      const dateValue = item.vendorPaidAt || order.vendorPaidAt || order.orderDate;
      const payIndex = bucket(dateValue);
      if (payIndex >= 0) outflow[payIndex] += (Number(item.vendorRate) || 0) * (Number(item.qty) || 1);
    });
  });
  state.expenses.filter(expense => expense.paid).forEach(expense => {
    const index = bucket(expense.date);
    if (index >= 0) outflow[index] += Number(expense.amount) || 0;
  });
  return { sales, cashIn, outflow, cashOut: outflow };
}

function inRange(dateString, start, end) {
  if (!dateString) return false;
  const date = new Date(`${dateString}T00:00:00`);
  return date >= start && date <= end;
}

function renderDashboard() {
  const { start, end } = getLatestPeriod();
  const periodOrders = state.orders.filter(order => inRange(order.orderDate, start, end) && order.status !== 'cancelled');
  const sales = periodOrders.reduce((sum, order) => sum + getOrderSale(order), 0);
  const receipts = periodOrders.reduce((sum, order) => sum + getCustomerReceipts(order), 0);
  const pendingVendor = periodOrders.reduce((sum, order) => sum + pendingVendorAmount(order), 0);
  const activeOrders = state.orders.filter(order => !order.returned && order.status !== 'cancelled').length;
  const knownStock = state.products.filter(item => item.owner === 'IKI SEWA' && item.stock != null).reduce((sum, item) => sum + item.stock, 0);
  const unknownProducts = state.products.filter(item => item.stock == null).length;
  const upcoming = state.orders.filter(order => !order.returned && order.status !== 'cancelled').sort((a, b) => a.endDate.localeCompare(b.endDate)).slice(0, 4);
  const reviewCount = state.products.filter(item => item.priceReview || item.price == null).length;
  const monthChart = getDailySeries(new Date().getFullYear(), new Date().getMonth());
  const dashboardActions = currentRole === 'admin'
    ? '<button class="button button-secondary" data-action="export-orders">↓ Ekspor</button><button class="button button-primary" data-action="new-order">＋ Buat penyewaan</button>'
    : currentRole === 'finance'
      ? '<button class="button button-secondary" data-action="export-finance">↓ Ekspor rekap</button><button class="button button-primary" data-action="new-order">＋ Buat penyewaan</button>'
      : '';
  return `
    ${pageHeading(`Selamat datang, ${escapeHtml((currentUser?.display_name || ROLE_INFO[currentRole].label).split(' ')[0])} 👋`, 'Pantau aktivitas IKI SEWA hari ini dari satu halaman.', dashboardActions)}
    <div class="alert-strip"><span class="alert-mark">!</span><div><strong>${reviewCount} data harga perlu ditinjau</strong><br/>Harga bermasalah atau varian barang yang belum cocok tetap ditandai agar tidak dipakai tanpa konfirmasi.</div><button class="text-link" data-view="equipment">Tinjau data →</button></div>
    <section class="stats-grid">
      ${statCard('Order aktif', activeOrders, '▤', 'Sedang diproses / belum kembali', '+2')}
      ${statCard('Nilai order periode', rupiah(sales), '↗', 'Periode vendor 10–10', '+8,4%')}
      ${statCard('Pembayaran pelanggan', rupiah(receipts), 'Rp', 'Tercatat dari order periode ini', '')}
      ${statCard('Tagihan vendor belum lunas', rupiah(pendingVendor), '◷', 'Termasuk rekap Pak Fahmi & Mas Bayu', '')}
    </section>
    <div class="dashboard-grid">
      <section class="panel">
        <div class="panel-head"><div><h2>Ringkasan keuangan</h2><p>Perbandingan nilai sewa dan uang keluar · bulan berjalan</p></div><div class="chart-legend"><span class="legend-key"><i></i>Penjualan sewa</span><span class="legend-key"><i class="gold"></i>Pengeluaran</span></div></div>
        ${renderBarChart(monthChart.sales, monthChart.outflow, ['1–5','6–10','11–15','16–20','21–25','26–akhir'])}
      </section>
      <section class="panel">
        <div class="panel-head"><div><h2>Jadwal pengembalian</h2><p>Order yang perlu dipantau</p></div><button class="text-link" data-view="returns">Lihat semua</button></div>
        <div class="mini-list">${upcoming.length ? upcoming.map(order => `
          <div class="mini-row"><span class="mini-icon">↩</span><div class="mini-copy"><strong>${escapeHtml(order.customer)}</strong><small>${escapeHtml(order.items.map(item => item.name).join(', '))}</small></div><div class="mini-meta">${dateLabel(order.endDate)}<small>${escapeHtml(order.id)}</small></div></div>`).join('') : '<div class="empty-state">Belum ada jadwal pengembalian.</div>'}</div>
      </section>
    </div>
    <div class="dashboard-grid">
      <section class="panel">
        <div class="panel-head"><div><h2>Transaksi terbaru</h2><p>Order terbaru yang tercatat</p></div><button class="text-link" data-view="orders">Lihat semua</button></div>
        ${renderRecentOrders()}
      </section>
      <section class="panel">
        <div class="panel-head"><div><h2>Ringkasan stok IKI SEWA</h2><p>Stok yang sudah diketahui</p></div><button class="text-link" data-view="equipment">Buka data alat</button></div>
        <div class="mini-row"><span class="mini-icon">▣</span><div class="mini-copy"><strong>${knownStock} unit stok tercatat</strong><small>Barang milik IKI SEWA</small></div><div class="mini-meta">${state.products.filter(item => item.owner === 'IKI SEWA').length}<small>jenis</small></div></div>
        <div class="mini-row"><span class="mini-icon">◷</span><div class="mini-copy"><strong>Stok vendor belum lengkap</strong><small>${unknownProducts} barang menunggu data stok</small></div><div class="mini-meta">${statusPill('Perlu konfirmasi', 'amber')}</div></div>
        <div class="mini-row"><span class="mini-icon">!</span><div class="mini-copy"><strong>Belum ada data stok Ciwamba</strong><small>Konfirmasi stok sebelum order vendor</small></div><div class="mini-meta">${statusPill('Manual', 'blue')}</div></div>
      </section>
    </div>`;
}

function renderBarChart(primary, secondary, labels) {
  const max = Math.max(1, ...primary, ...secondary);
  return `<div class="chart">${labels.map((label, index) => `
    <div class="chart-column"><div class="bar" style="height:${Math.max(4, primary[index] / max * 100)}%"></div><div class="bar secondary" style="height:${Math.max(4, secondary[index] / max * 100)}%"></div><span class="chart-label">${label}</span></div>`).join('')}</div><div class="chart-y-labels"><span>Rp0</span><span>Rp1 jt</span><span>Rp2 jt</span><span>Rp3 jt</span></div>`;
}

function renderRecentOrders() {
  const orders = [...state.orders].sort((a, b) => b.orderDate.localeCompare(a.orderDate)).slice(0, 4);
  return `<div class="mini-list">${orders.map(order => `<div class="mini-row"><span class="mini-icon">▤</span><div class="mini-copy"><strong>${escapeHtml(order.customer)}</strong><small>${escapeHtml(order.id)} · ${escapeHtml(order.items.map(item => item.name).join(', '))}</small></div><div class="mini-meta">${rupiah(getOrderSale(order))}<small>${statusPill(order.returned ? 'Selesai' : order.status === 'pending' ? 'Menunggu DP' : 'Berjalan', order.returned ? 'green' : order.status === 'pending' ? 'amber' : 'blue')}</small></div></div>`).join('')}</div>`;
}

function renderOrders() {
  const orders = [...state.orders].sort((a, b) => b.orderDate.localeCompare(a.orderDate));
  const orderActions = `${currentRole === 'admin' ? '<button class="button button-secondary" data-action="export-orders">↓ Ekspor</button>' : ''}<button class="button button-primary" data-action="new-order">＋ Tambah order</button>`;
  return `
    ${pageHeading('Transaksi Penyewaan', currentRole === 'finance' ? 'Bantu Admin membuat order dan mencatat DP/pembayaran pelanggan.' : 'Catat order, DP pelanggan, dan kewajiban vendor.', orderActions)}
    <div class="summary-row">
      <div class="summary-box"><span>Order aktif</span><strong>${orders.filter(order => !order.returned && order.status !== 'cancelled').length}</strong><small>Belum selesai dikembalikan</small></div>
      <div class="summary-box"><span>Menunggu DP</span><strong>${orders.filter(order => order.status === 'pending').length}</strong><small>Belum menjadi order terkonfirmasi</small></div>
      <div class="summary-box"><span>Pembayaran pelanggan</span><strong>${rupiah(orders.reduce((sum, order) => sum + getCustomerReceipts(order), 0))}</strong><small>Termasuk pembayaran denda</small></div>
      <div class="summary-box"><span>Belum kembali</span><strong>${orders.filter(order => !order.returned && order.status !== 'cancelled').length}</strong><small>Termasuk order aktif</small></div>
    </div>
    <section class="table-panel">
      <div class="table-toolbar"><div class="toolbar-left"><input class="table-search" id="orderSearch" placeholder="Cari pelanggan, barang, atau nomor order..." /><select class="filter-select" id="orderStatusFilter"><option value="">Semua status</option><option value="pending">Menunggu DP</option><option value="confirmed">Berjalan</option><option value="returned">Selesai</option></select></div><div class="toolbar-right"><button class="button button-secondary button-small" data-action="period-info">Periode vendor: 10–10</button></div></div>
      <div class="table-wrap"><table><thead><tr><th>Order / pelanggan</th><th>Tanggal sewa</th><th>Barang</th><th>Total sewa</th><th>DP</th><th>Status</th><th></th></tr></thead><tbody id="ordersTableBody">${renderOrderRows(orders)}</tbody></table></div>
    </section>`;
}

function renderOrderRows(orders) {
  if (!orders.length) return '<tr><td colspan="7" class="empty-state">Belum ada order yang cocok.</td></tr>';
  return orders.map(order => {
    const status = order.returned ? statusPill('Selesai', 'green') : order.status === 'pending' ? statusPill('Menunggu DP', 'amber') : statusPill('Berjalan', 'blue');
    return `<tr data-order-row data-status="${order.returned ? 'returned' : order.status}">
      <td><span class="table-primary">${escapeHtml(order.id)}</span><span class="table-sub">${escapeHtml(order.customer)} · ${escapeHtml(order.phone || '—')}</span></td>
      <td>${dateLabel(order.startDate)}<span class="table-sub">s.d. ${dateLabel(order.endDate)}</span></td>
      <td>${escapeHtml(order.items.map(item => `${item.name} ×${item.qty}`).join(', '))}<span class="table-sub">${escapeHtml([...new Set(order.items.map(item => item.owner))].join(', '))}</span></td>
      <td><strong>${rupiah(getOrderSale(order))}</strong></td>
      <td>${rupiah(getCustomerReceipts(order))}<span class="table-sub">${getOrderBalance(order) === 0 ? 'Lunas' : `Sisa ${rupiah(getOrderBalance(order))}`}</span></td>
      <td>${status}</td>
      <td><div class="table-actions"><button class="button button-secondary button-small" data-action="print-note" data-id="${escapeHtml(order.id)}">Nota</button>${getOrderBalance(order) > 0 && order.status !== 'pending' && ['admin', 'finance'].includes(currentRole) ? `<button class="button button-secondary button-small" data-action="record-payment" data-id="${escapeHtml(order.id)}">Catat pembayaran</button>` : ''}${currentRole === 'admin' && !order.returned && order.status !== 'pending' ? (hasRecordedRentalPayment(order) ? `<button class="button button-secondary button-small" data-action="return-order" data-id="${escapeHtml(order.id)}">Proses kembali</button>` : '<button class="button button-secondary button-small" disabled title="Catat pembayaran sebelum pengembalian">Catat pembayaran dulu</button>') : ''}${order.status === 'pending' && ['admin', 'finance'].includes(currentRole) ? `<button class="button button-secondary button-small" data-action="mark-dp" data-id="${escapeHtml(order.id)}">Catat DP</button>` : ''}</div></td>
    </tr>`;
  }).join('');
}

function renderReturns() {
  const active = state.orders.filter(order => !order.returned && order.status !== 'cancelled');
  const completed = state.orders.filter(order => order.returned);
  return `
    ${pageHeading('Pengembalian', 'Catat kondisi barang, keterlambatan, dan denda kerusakan / kehilangan.', '<button class="button button-secondary" data-action="return-policy">Aturan denda</button>')}
    <div class="alert-strip"><span class="alert-mark">i</span><div><strong>Denda terlambat: 15% dari harga sewa barang per jam.</strong><br/>Denda kerusakan atau kehilangan diisi Finance sesuai barang dan kesepakatan.</div></div>
    <div class="summary-row">
      <div class="summary-box"><span>Belum dikembalikan</span><strong>${active.length}</strong><small>Perlu dipantau tim</small></div>
      <div class="summary-box"><span>Sudah kembali</span><strong>${completed.length}</strong><small>Riwayat tercatat</small></div>
      <div class="summary-box"><span>Denda terlambat</span><strong>${rupiah(state.orders.reduce((sum, order) => sum + (Number(order.lateFee) || 0), 0))}</strong><small>Akumulasi dari data order</small></div>
      <div class="summary-box"><span>Denda barang</span><strong>${rupiah(state.orders.reduce((sum, order) => sum + (Number(order.damageFee) || 0), 0))}</strong><small>Diisi Finance</small></div>
    </div>
    <section class="table-panel">
      <div class="table-toolbar"><div class="toolbar-left"><h2 class="section-title">Barang belum kembali</h2></div><div class="toolbar-right"><span class="table-sub">Satu order dapat berisi beberapa jenis barang</span></div></div>
      <div class="table-wrap"><table><thead><tr><th>Order / pelanggan</th><th>Barang</th><th>Jadwal kembali</th><th>Status</th><th></th></tr></thead><tbody>
      ${active.length ? active.map(order => `<tr><td><span class="table-primary">${escapeHtml(order.id)}</span><span class="table-sub">${escapeHtml(order.customer)}</span></td><td>${escapeHtml(order.items.map(item => `${item.name} ×${item.qty}`).join(', '))}</td><td>${dateLabel(order.endDate)}</td><td>${statusPill(new Date(`${order.endDate}T23:59:59`) < new Date() ? 'Lewat jadwal' : 'Menunggu', new Date(`${order.endDate}T23:59:59`) < new Date() ? 'red' : 'amber')}</td><td>${hasRecordedRentalPayment(order) ? `<button class="button button-primary button-small" data-action="return-order" data-id="${escapeHtml(order.id)}">Catat pengembalian</button>` : '<button class="button button-primary button-small" disabled title="Catat pembayaran sebelum pengembalian">Catat pembayaran dulu</button><span class="table-sub">Pembayaran perlu dicatat sebelum pengembalian</span>'}</td></tr>`).join('') : '<tr><td colspan="5" class="empty-state">Semua barang sudah kembali.</td></tr>'}
      </tbody></table></div>
    </section>
    <section class="table-panel section-spacer">
      <div class="table-toolbar"><h2 class="section-title">Riwayat pengembalian</h2></div>
      <div class="table-wrap"><table><thead><tr><th>Order</th><th>Pelanggan</th><th>Tanggal kembali</th><th>Denda terlambat</th><th>Denda barang</th><th>Total denda</th><th>Terbayar</th><th>Sisa denda</th><th>Kondisi</th><th>Aksi</th></tr></thead><tbody>
      ${completed.length ? completed.map(order => `<tr><td><strong>${escapeHtml(order.id)}</strong></td><td>${escapeHtml(order.customer)}</td><td>${dateLabel(order.returnDate)}</td><td>${rupiah(order.lateFee || 0)}</td><td>${rupiah(order.damageFee || 0)}</td><td><strong>${rupiah(getPenaltyAmount(order))}</strong></td><td>${rupiah(getPenaltyReceipts(order))}</td><td>${rupiah(getPenaltyBalance(order))}</td><td>${escapeHtml(order.returnCondition || 'Baik')}</td><td><div class="table-actions">${currentRole === 'finance' ? `<button class="button button-secondary button-small" data-action="damage-fee" data-id="${escapeHtml(order.id)}">Atur denda</button>` : ''}${getPenaltyBalance(order) > 0 && ['admin', 'finance'].includes(currentRole) ? `<button class="button button-secondary button-small" data-action="record-penalty" data-id="${escapeHtml(order.id)}">Catat bayar</button>` : '—'}</div></td></tr>`).join('') : '<tr><td colspan="10" class="empty-state">Riwayat pengembalian akan tampil di sini.</td></tr>'}
      </tbody></table></div>
    </section>`;
}

function renderCustomers() {
  const customers = [...state.customers].sort((a, b) => a.name.localeCompare(b.name));
  const linkedOrders = customer => state.orders.filter(order => order.customerId === customer.id);
  return `
    ${pageHeading('Data Pelanggan', 'Kelola profil pelanggan untuk transaksi berikutnya; nota dan transaksi lama tetap menyimpan data saat order dibuat.', '<button class="button button-primary" data-action="new-customer">＋ Tambah pelanggan</button>')}
    <div class="summary-row">
      <div class="summary-box"><span>Pelanggan tersimpan</span><strong>${customers.length}</strong><small>Profil untuk order berikutnya</small></div>
      <div class="summary-box"><span>Transaksi tercatat</span><strong>${state.orders.length}</strong><small>Riwayat transaksi tidak berubah saat profil diperbarui</small></div>
    </div>
    <section class="table-panel">
      <div class="table-toolbar"><div class="toolbar-left"><input class="table-search" id="customerSearch" placeholder="Cari nama atau nomor WhatsApp..." /></div></div>
      <div class="table-wrap"><table><thead><tr><th>Nama pelanggan</th><th>No. WhatsApp</th><th>Jumlah transaksi</th><th>Transaksi terakhir</th><th></th></tr></thead><tbody id="customersBody">
        ${renderCustomerRows(customers, linkedOrders)}
      </tbody></table></div>
    </section>
    <div class="inline-note section-spacer">Profil yang diperbarui hanya dipakai untuk transaksi berikutnya. Data pelanggan yang tercatat di transaksi lama tetap menjadi salinan riwayat saat order dibuat.</div>`;
}

function renderCustomerRows(customers, linkedOrders) {
  if (!customers.length) return '<tr><td colspan="5" class="empty-state">Belum ada data pelanggan. Pelanggan akan tersimpan saat order dibuat.</td></tr>';
  return customers.map(customer => {
    const orders = linkedOrders(customer).sort((a, b) => b.orderDate.localeCompare(a.orderDate));
    return `<tr data-customer-row data-search="${escapeHtml(`${customer.name} ${customer.phone}`.toLowerCase())}">
      <td><span class="table-primary">${escapeHtml(customer.name)}</span></td>
      <td>${escapeHtml(customer.phone || '—')}</td>
      <td>${orders.length}</td>
      <td>${orders.length ? dateLabel(orders[0].orderDate) : '—'}</td>
      <td><button class="button button-secondary button-small" data-action="edit-customer" data-id="${escapeHtml(customer.id)}">Ubah profil</button></td>
    </tr>`;
  }).join('');
}

function ownerClass(owner) {
  return owner === 'IKI SEWA' ? 'iki' : '';
}

function productPriceLabel(product) {
  if (product.price == null) return '<span class="price-review">Menunggu konfirmasi</span>';
  return `${rupiah(product.price)}${product.priceReview ? ' <span class="price-review">Perlu cek</span>' : ''}`;
}

function renderEquipment() {
  const products = [...state.products].sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
  const knownUnits = products.filter(product => product.stock != null).reduce((sum, product) => sum + Number(product.stock), 0);
  const unknownStock = products.filter(product => product.stock == null).length;
  const needsReview = products.filter(product => product.priceReview || product.price == null).length;
  return `
    ${pageHeading('Data Alat', 'Katalog harga, kepemilikan, dan stok barang IKI SEWA & mitra.', currentRole === 'admin' ? '<button class="button button-secondary" data-action="export-equipment">↓ Ekspor</button><button class="button button-primary" data-action="new-product">＋ Tambah alat</button>' : '<button class="button button-secondary" data-action="export-equipment">↓ Ekspor</button>')}
    <div class="summary-row">
      <div class="summary-box"><span>Jenis barang</span><strong>${products.length}</strong><small>Terdaftar di katalog awal</small></div>
      <div class="summary-box"><span>Stok diketahui</span><strong>${knownUnits} unit</strong><small>Gabungan stok IKI SEWA & mitra</small></div>
      <div class="summary-box"><span>Stok belum diketahui</span><strong>${unknownStock} jenis</strong><small>Bukan berarti stoknya nol</small></div>
      <div class="summary-box"><span>Harga perlu ditinjau</span><strong>${needsReview}</strong><small>Belum diatur atau varian perlu cocok</small></div>
    </div>
    <section class="table-panel">
      <div class="table-toolbar"><div class="toolbar-left"><input class="table-search" id="equipmentSearch" placeholder="Cari nama barang atau pemilik..." /><select class="filter-select" id="ownerFilter"><option value="">Semua pemilik</option>${['IKI SEWA', ...state.vendors].map(owner => `<option>${escapeHtml(owner)}</option>`).join('')}</select></div><div class="toolbar-right"><span class="table-sub">Harga vendor fleksibel dapat diisi saat order</span></div></div>
      <div class="table-wrap"><table><thead><tr><th>Nama barang</th><th>Pemilik</th><th>Harga sewa IKI</th><th>Bagian vendor</th><th>Stok</th><th>Catatan</th>${currentRole === 'admin' ? '<th></th>' : ''}</tr></thead><tbody id="equipmentBody">
      ${renderEquipmentRows(products)}
      </tbody></table></div>
    </section>
    <div class="inline-note section-spacer">Barang Mas Bayu & Pak Fahmi memakai rekap periode 10–10. Vendor lain dibayar saat pemesanan. Stok vendor tanpa data ditandai “Belum diketahui” dan wajib dikonfirmasi sebelum order dijanjikan.</div>`;
}

function renderEquipmentRows(products) {
  return products.map(product => `<tr data-product-row data-owner="${escapeHtml(product.owner)}" data-search="${escapeHtml(`${product.name} ${product.owner}`.toLowerCase())}">
    <td><span class="table-primary">${escapeHtml(product.name)}</span><span class="table-sub">${escapeHtml(product.category || 'Peralatan')}</span></td>
    <td><span class="owner-tag ${ownerClass(product.owner)}">${escapeHtml(product.owner)}</span></td>
    <td>${productPriceLabel(product)}</td>
    <td>${product.owner === 'IKI SEWA' ? '—' : rupiah(product.vendorRate)}</td>
    <td>${product.stock == null ? '<span class="stock-unknown">Belum diketahui</span>' : `<span class="stock-known">${product.stock} unit</span>`}</td>
    <td>${product.note ? `<span class="price-review">${escapeHtml(product.note)}</span>` : '—'}</td>
    ${currentRole === 'admin' ? `<td><button class="button button-secondary button-small" data-action="edit-product" data-id="${escapeHtml(product.id)}">Ubah</button></td>` : ''}
  </tr>`).join('');
}

function renderFinance() {
  const { start, end } = getLatestPeriod();
  const periodOrders = state.orders.filter(order => inRange(order.orderDate, start, end) && order.status !== 'cancelled');
  const sales = periodOrders.reduce((sum, order) => sum + getOrderSale(order), 0);
  const received = state.orders.reduce((sum, order) => sum + getCustomerPayments(order)
    .filter(payment => inRange(payment.date, start, end))
    .reduce((orderSum, payment) => orderSum + (Number(payment.amount) || 0), 0), 0);
  const vendorsDue = periodOrders.reduce((sum, order) => sum + pendingVendorAmount(order), 0);
  const expenses = state.expenses.filter(expense => inRange(expense.date, start, end)).reduce((sum, expense) => sum + Number(expense.amount), 0);
  const returnedOrders = state.orders.filter(order => order.status !== 'cancelled'
    && order.returned
    && inRange(order.returnDate || order.endDate, start, end));
  const penaltiesAssessed = returnedOrders.reduce((sum, order) => sum + getPenaltyAmount(order), 0);
  const penaltiesCollected = state.orders.reduce((sum, order) => sum + getCustomerPayments(order)
    .filter(payment => payment.type === 'Denda' && inRange(payment.date, start, end))
    .reduce((orderSum, payment) => orderSum + (Number(payment.amount) || 0), 0), 0);
  const penaltiesOutstanding = returnedOrders.reduce((sum, order) => sum + getPenaltyBalance(order), 0);
  const ownOrders = periodOrders.filter(order => order.items.every(item => item.owner === 'IKI SEWA'));
  const vendorOrders = periodOrders.filter(order => order.items.some(item => item.owner !== 'IKI SEWA'));
  return `
    ${pageHeading('Keuangan', 'Rekap penjualan sewa, bagian vendor, dan pengeluaran.', currentRole === 'finance' ? '<button class="button button-secondary" data-action="export-finance">↓ Ekspor rekap</button><button class="button button-primary" data-action="new-expense">＋ Catat pengeluaran</button>' : '<button class="button button-secondary" data-action="export-finance">↓ Ekspor rekap</button>')}
    <div class="period-banner"><div><span class="eyebrow">PERIODE VENDOR</span><strong>${dateLabel(start.toISOString().slice(0, 10))} — ${dateLabel(end.toISOString().slice(0, 10))}</strong></div><span>${statusPill('Siklus 10–10', 'blue')}</span></div>
    <div class="summary-row">
      <div class="summary-box"><span>Nilai order sewa</span><strong>${rupiah(sales)}</strong><small>Order dikonfirmasi dalam periode</small></div>
      <div class="summary-box"><span>Uang pelanggan masuk</span><strong>${rupiah(received)}</strong><small>Catatan pembayaran yang tersedia</small></div>
      <div class="summary-box"><span>Bagian vendor belum lunas</span><strong>${rupiah(vendorsDue)}</strong><small>Fahmi & Bayu masuk rekap tanggal 10</small></div>
      <div class="summary-box"><span>Denda pengembalian</span><strong>${rupiah(penaltiesAssessed)}</strong><small>Terbayar periode ${rupiah(penaltiesCollected)} · sisa saat ini ${rupiah(penaltiesOutstanding)}</small></div>
      <div class="summary-box"><span>Pengeluaran operasional</span><strong>${rupiah(expenses)}</strong><small>Tercatat dalam periode</small></div>
    </div>
    <div class="dashboard-grid">
      <section class="table-panel">
        <div class="table-toolbar"><div><h2 class="section-title">Barang IKI SEWA</h2><span class="table-sub">${ownOrders.length} order pada periode ini</span></div></div>
        <div class="table-wrap"><table><thead><tr><th>Order</th><th>Barang</th><th>Nilai sewa</th><th>Terbayar</th><th>Sisa</th></tr></thead><tbody>
        ${renderFinanceRows(ownOrders, true)}
        </tbody></table></div>
      </section>
      <section class="table-panel">
        <div class="table-toolbar"><div><h2 class="section-title">Barang Vendor</h2><span class="table-sub">${vendorOrders.length} order pada periode ini</span></div></div>
        <div class="table-wrap"><table><thead><tr><th>Order / vendor</th><th>Barang</th><th>Nilai sewa</th><th>Bagian vendor</th><th>Status bayar</th></tr></thead><tbody>
        ${renderFinanceRows(vendorOrders, false)}
        </tbody></table></div>
      </section>
    </div>
    <section class="table-panel section-spacer">
      <div class="table-toolbar"><div><h2 class="section-title">Rekap denda pengembalian</h2><span class="table-sub">${returnedOrders.length} order kembali pada periode ini</span></div></div>
      <div class="table-wrap"><table><thead><tr><th>Order / pelanggan</th><th>Tanggal kembali</th><th>Terlambat</th><th>Rusak / hilang</th><th>Total denda</th><th>Terbayar</th><th>Sisa</th><th></th></tr></thead><tbody>
      ${returnedOrders.length ? returnedOrders.map(order => `<tr><td><strong>${escapeHtml(order.id)}</strong><span class="table-sub">${escapeHtml(order.customer)}</span></td><td>${dateLabel(order.returnDate || order.endDate)}</td><td>${rupiah(order.lateFee || 0)}</td><td>${rupiah(order.damageFee || 0)}</td><td><strong>${rupiah(getPenaltyAmount(order))}</strong></td><td>${rupiah(getPenaltyReceipts(order))}</td><td>${rupiah(getPenaltyBalance(order))}</td><td><div class="table-actions">${currentRole === 'finance' ? `<button class="button button-secondary button-small" data-action="damage-fee" data-id="${escapeHtml(order.id)}">Atur denda</button>` : ''}${getPenaltyBalance(order) > 0 && ['admin', 'finance'].includes(currentRole) ? `<button class="button button-secondary button-small" data-action="record-penalty" data-id="${escapeHtml(order.id)}">Catat bayar</button>` : ''}${currentRole !== 'finance' && getPenaltyBalance(order) === 0 ? '—' : ''}</div></td></tr>`).join('') : '<tr><td colspan="8" class="empty-state">Belum ada pengembalian pada periode ini.</td></tr>'}
      </tbody></table></div>
    </section>
    <section class="table-panel section-spacer">
      <div class="table-toolbar"><div><h2 class="section-title">Pengeluaran non-sewa</h2><span class="table-sub">Pembelian stok dan biaya operasional dicatat terpisah dari order sewa.</span></div>${currentRole === 'finance' ? '<button class="button button-secondary button-small" data-action="new-expense">＋ Catat</button>' : ''}</div>
      <div class="table-wrap"><table><thead><tr><th>Tanggal</th><th>Kategori</th><th>Uraian</th><th>Jumlah</th><th>Status</th></tr></thead><tbody>
      ${state.expenses.filter(expense => inRange(expense.date, start, end)).map(expense => `<tr><td>${dateLabel(expense.date)}</td><td>${escapeHtml(expense.category)}</td><td>${escapeHtml(expense.description)}</td><td><strong>${rupiah(expense.amount)}</strong></td><td>${statusPill(expense.paid ? 'Dibayar' : 'Belum dibayar', expense.paid ? 'green' : 'amber')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-state">Belum ada pengeluaran di periode ini.</td></tr>'}
      </tbody></table></div>
    </section>
    <div class="inline-note section-spacer">Laporan ini masih mengikuti tanggal order dan catatan pembayaran yang dimasukkan. Siklus vendor 10–10 berbeda dari laporan bulanan kalender.</div>`;
}

function renderFinanceRows(orders, own) {
  if (!orders.length) return `<tr><td colspan="${own ? 5 : 5}" class="empty-state">Belum ada transaksi pada periode ini.</td></tr>`;
  return orders.map(order => {
    if (own) {
      return `<tr><td><strong>${escapeHtml(order.id)}</strong><span class="table-sub">${escapeHtml(order.customer)}</span></td><td>${escapeHtml(order.items.map(item => `${item.name} ×${item.qty}`).join(', '))}</td><td>${rupiah(getOrderSale(order))}</td><td>${rupiah(getRentalReceipts(order))}</td><td>${rupiah(Math.max(0, getOrderSale(order) - getRentalReceipts(order)))}</td></tr>`;
    }
    const due = vendorAmount(order);
    const owners = [...new Set(order.items.map(item => item.owner).filter(owner => owner !== 'IKI SEWA'))];
    const pending = pendingVendorAmount(order);
    const periodicDue = order.items.some(item => item.owner !== 'IKI SEWA' && vendorPeriodic(item.owner) && !(item.vendorPaid ?? order.vendorPaid));
    return `<tr><td><strong>${escapeHtml(order.id)}</strong><span class="table-sub">${escapeHtml(owners.join(', '))}</span></td><td>${escapeHtml(order.items.filter(item => item.owner !== 'IKI SEWA').map(item => `${item.name} ×${item.qty}`).join(', '))}</td><td>${rupiah(getOrderSale(order))}</td><td>${rupiah(due)}</td><td>${pending === 0 ? statusPill('Lunas', 'green') : `${statusPill(periodicDue ? 'Rekap periode' : 'Bayar saat order', 'amber')}${currentRole === 'finance' && periodicDue ? `<button class="button button-secondary button-small section-spacer" data-action="settle-order" data-id="${escapeHtml(order.id)}">Tandai lunas</button>` : ''}`}</td></tr>`;
  }).join('');
}

function renderReports() {
  const reportMode = document.getElementById('reportMode')?.value || 'year';
  const calendarYear = new Date().getFullYear();
  const monthValue = document.getElementById('reportMonth')?.value || todayISO().slice(0, 7);
  const [selectedYear, selectedMonth] = (reportMode === 'month' ? monthValue : String(document.getElementById('reportYear')?.value || calendarYear)).split('-').map(Number);
  const series = reportMode === 'month' ? getDailySeries(selectedYear, selectedMonth - 1) : getYearSeries(selectedYear);
  const periodOrders = state.orders.filter(order => order.status !== 'cancelled' && (reportMode === 'month' ? order.orderDate.startsWith(monthValue) : order.orderDate.startsWith(String(selectedYear))));
  const total = periodOrders.reduce((sum, order) => sum + getOrderSale(order), 0);
  const paid = (reportMode === 'month' ? series.cashIn : series.cashIn).reduce((sum, amount) => sum + amount, 0);
  const dueVendor = periodOrders.reduce((sum, order) => sum + pendingVendorAmount(order), 0);
  const periodPenaltyOrders = state.orders.filter(order => order.status !== 'cancelled'
    && getPenaltyAmount(order) > 0
    && (reportMode === 'month'
      ? (order.returnDate || order.endDate || '').startsWith(monthValue)
      : (order.returnDate || order.endDate || '').startsWith(String(selectedYear))));
  const penaltyTotal = periodPenaltyOrders.reduce((sum, order) => sum + getPenaltyAmount(order), 0);
  const periodLabel = reportMode === 'month'
    ? new Date(`${monthValue}-01T00:00:00`).toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
    : String(selectedYear);
  const periodOptions = reportMode === 'month'
    ? `<select class="filter-select" id="reportMode"><option value="month" selected>Bulanan</option><option value="year">Tahunan</option></select><input class="filter-select" id="reportMonth" type="month" value="${monthValue}" />`
    : `<select class="filter-select" id="reportMode"><option value="month">Bulanan</option><option value="year" selected>Tahunan</option></select><select class="filter-select" id="reportYear">${[calendarYear, calendarYear - 1, calendarYear - 2].map(year => `<option ${year === selectedYear ? 'selected' : ''}>${year}</option>`).join('')}</select>`;
  const labels = reportMode === 'month' ? ['1–5','6–10','11–15','16–20','21–25','26–akhir'] : ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
  return `
    ${pageHeading('Laporan', 'Tren penjualan dan arus kas berdasarkan bulan kalender.', `${periodOptions}<button class="button button-secondary" data-action="export-finance">↓ Ekspor</button>`)}
    <div class="summary-row">
      <div class="summary-box"><span>Nilai order tercatat</span><strong>${rupiah(total)}</strong><small>Order yang tidak dibatalkan</small></div>
      <div class="summary-box"><span>Uang pelanggan masuk</span><strong>${rupiah(paid)}</strong><small>Bukan nilai order yang belum dibayar</small></div>
      <div class="summary-box"><span>Tagihan vendor tertunda</span><strong>${rupiah(dueVendor)}</strong><small>Belum termasuk pengeluaran umum</small></div>
      <div class="summary-box"><span>Denda pengembalian</span><strong>${rupiah(penaltyTotal)}</strong><small>Dibebankan pada tanggal kembali</small></div>
      <div class="summary-box"><span>Periode laporan</span><strong>${periodLabel}</strong><small>${reportMode === 'month' ? 'Bulan kalender' : 'Januari sampai Desember'}</small></div>
    </div>
    <div class="chart-card-grid">
      <section class="panel">
        <div class="panel-head"><div><h2>Penjualan sewa ${reportMode === 'month' ? 'per rentang tanggal' : 'per bulan'}</h2><p>Nilai order yang dikonfirmasi · ${periodLabel}</p></div><span class="status-pill status-blue">${reportMode === 'month' ? '6 rentang' : '12 bulan'}</span></div>
        ${renderBarChart(series.sales, series.sales.map(() => 0), labels)}
      </section>
      <section class="panel">
        <div class="panel-head"><div><h2>Arus kas IKI SEWA</h2><p>Uang masuk dibanding uang keluar · ${periodLabel}</p></div><div class="chart-legend"><span class="legend-key"><i></i>Masuk</span><span class="legend-key"><i class="gold"></i>Keluar</span></div></div>
        ${renderBarChart(series.cashIn, series.cashOut, labels)}
      </section>
    </div>
    <div class="inline-note section-spacer">Penjualan dihitung dari tanggal order. Arus kas dihitung dari tanggal pembayaran yang dicatat dan pengeluaran yang ditandai sudah dibayar. Siklus vendor 10–10 tetap terpisah dari laporan kalender.</div>`;
}

function renderPerformance() {
  const selected = document.getElementById('performanceRole')?.value || 'admin';
  const roleNames = { admin: 'Admin', finance: 'Finance', ceo: 'CEO' };
  const indicators = state.teamTargets[selected] || [];
  return `
    ${pageHeading('Kinerja Tim', 'Target dan hasil membantu evaluasi; gaji tidak berubah otomatis.', `<select class="filter-select" id="performanceRole">${Object.entries(roleNames).map(([key, label]) => `<option value="${key}" ${key === selected ? 'selected' : ''}>${label}</option>`).join('')}</select>`)}
    <div class="alert-strip"><span class="alert-mark">i</span><div><strong>Indikator adalah alat bantu evaluasi, bukan penentu gaji otomatis.</strong><br/>Target, bonus, dan perubahan gaji tetap perlu disepakati pemilik serta ditinjau Finance.</div></div>
    <div class="kpi-grid">${indicators.map(item => {
      const progress = Math.min(100, item.target ? item.actual / item.target * 100 : 0);
      return `<article class="kpi-card"><h3>${escapeHtml(item.title)}</h3><div class="kpi-value">${item.actual}${item.unit}</div><div class="progress-track"><div class="progress-fill" style="width:${progress}%"></div></div><small>Target ${item.target}${item.unit} · Capaian ${Math.round(progress)}% dari target</small></article>`;
    }).join('')}</div>
    <section class="panel section-spacer"><div class="panel-head"><div><h2>Alur evaluasi yang disarankan</h2><p>Sistem menghitung indikator terukur; atasan mengisi catatan untuk indikator kualitatif.</p></div></div>
      <div class="two-col"><div class="inline-note"><strong>Tim operasional:</strong> Admin mencatat order dan pengembalian. Sistem menghitung kelengkapan data dan kepatuhan DP. CEO meninjau kinerja Admin dan tim desain.</div><div class="inline-note"><strong>Finance & CEO:</strong> Finance mencatat bukti transaksi dan pelunasan. Target CFO serta kompensasi CEO disetujui bersama pemilik, bukan ditentukan sendiri.</div></div>
    </section>`;
}

function renderUsers() {
  return `
    ${pageHeading('Pengguna & Akses', 'Akun dan hak akses tim dikelola melalui Supabase Authentication.')}
    <div class="alert-strip"><span class="alert-mark">i</span><div><strong>Penambahan akun perlu dua langkah.</strong><br/>Buat akun email di Supabase Authentication, lalu tetapkan perannya pada tabel <code>iki_team_roles</code>. Jangan membagikan satu kata sandi untuk seluruh tim.</div></div>
    <section class="panel"><div class="panel-head"><div><h2>Peran yang tersedia</h2><p>Hak akses sistem ditentukan oleh peran yang tersimpan di database.</p></div></div><div class="two-col"><div><strong class="table-primary">Admin</strong><p class="table-sub">Penyewaan, pengembalian, pelanggan, dan data alat.</p></div><div><strong class="table-primary">Finance</strong><p class="table-sub">Membuat order, mencatat pembayaran pelanggan, denda, pelunasan vendor, dan laporan.</p></div><div><strong class="table-primary">CEO</strong><p class="table-sub">Akses lihat ringkasan, keuangan, data alat, dan laporan.</p></div><div><strong class="table-primary">Akun Anda</strong><p class="table-sub">${escapeHtml(currentUser?.email || '—')} · ${escapeHtml(ROLE_INFO[currentRole].label)}</p></div></div></section>`;
}

function bindPageEvents() {
  document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.view)));
  document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => handleAction(button.dataset.action, button.dataset.id)));
  const orderSearch = document.getElementById('orderSearch');
  if (orderSearch) orderSearch.addEventListener('input', filterOrders);
  const orderFilter = document.getElementById('orderStatusFilter');
  if (orderFilter) orderFilter.addEventListener('change', filterOrders);
  const equipmentSearch = document.getElementById('equipmentSearch');
  if (equipmentSearch) equipmentSearch.addEventListener('input', filterEquipment);
  const ownerFilter = document.getElementById('ownerFilter');
  if (ownerFilter) ownerFilter.addEventListener('change', filterEquipment);
  const performanceRole = document.getElementById('performanceRole');
  if (performanceRole) performanceRole.addEventListener('change', renderPage);
  const customerSearch = document.getElementById('customerSearch');
  if (customerSearch) customerSearch.addEventListener('input', filterCustomers);
  const reportYear = document.getElementById('reportYear');
  if (reportYear) reportYear.addEventListener('change', renderPage);
  const reportMode = document.getElementById('reportMode');
  if (reportMode) reportMode.addEventListener('change', renderPage);
  const reportMonth = document.getElementById('reportMonth');
  if (reportMonth) reportMonth.addEventListener('change', renderPage);
}

function filterCustomers() {
  const search = (document.getElementById('customerSearch')?.value || '').toLowerCase();
  const filtered = state.customers.filter(customer => `${customer.name} ${customer.phone}`.toLowerCase().includes(search));
  document.getElementById('customersBody').innerHTML = renderCustomerRows(filtered, customer => state.orders.filter(order => order.customerId === customer.id));
  document.querySelectorAll('[data-action="edit-customer"]').forEach(button => button.addEventListener('click', () => handleAction(button.dataset.action, button.dataset.id)));
}

function filterOrders() {
  const search = (document.getElementById('orderSearch')?.value || '').toLowerCase();
  const status = document.getElementById('orderStatusFilter')?.value || '';
  const filtered = state.orders.filter(order => {
    const text = `${order.id} ${order.customer} ${order.items.map(item => item.name).join(' ')}`.toLowerCase();
    const rowStatus = order.returned ? 'returned' : order.status;
    return text.includes(search) && (!status || rowStatus === status);
  }).sort((a, b) => b.orderDate.localeCompare(a.orderDate));
  document.getElementById('ordersTableBody').innerHTML = renderOrderRows(filtered);
  document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => handleAction(button.dataset.action, button.dataset.id)));
}

function filterEquipment() {
  const search = (document.getElementById('equipmentSearch')?.value || '').toLowerCase();
  const owner = document.getElementById('ownerFilter')?.value || '';
  const products = state.products.filter(product => `${product.name} ${product.owner}`.toLowerCase().includes(search) && (!owner || product.owner === owner));
  document.getElementById('equipmentBody').innerHTML = renderEquipmentRows(products);
  document.querySelectorAll('[data-action="edit-product"]').forEach(button => button.addEventListener('click', () => handleAction(button.dataset.action, button.dataset.id)));
}

function handleAction(action, id) {
  const actionRoles = {
    'new-order': ['admin', 'finance'],
    'new-customer': ['admin'],
    'edit-customer': ['admin'],
    'return-order': ['admin'],
    'damage-fee': ['finance'],
    'settle-order': ['finance'],
    'record-payment': ['admin', 'finance'],
    'record-penalty': ['admin', 'finance'],
    'edit-product': ['admin'],
    'new-product': ['admin'],
    'new-expense': ['finance'],
    'export-orders': ['admin'],
    'export-finance': ['finance', 'ceo'],
    'mark-dp': ['admin', 'finance']
  };
  if (actionRoles[action] && !actionRoles[action].includes(currentRole)) {
    toast('Peran Anda tidak memiliki izin untuk tindakan ini.');
    return;
  }
  const actions = {
    'new-order': openOrderModal,
    'new-customer': () => openCustomerModal(),
    'edit-customer': () => openCustomerModal(id),
    'return-order': () => openReturnModal(id),
    'damage-fee': () => openDamageFeeModal(id),
    'print-note': () => printOrderNote(id),
    'settle-order': () => settleVendorOrder(id),
    'record-payment': () => recordCustomerPayment(id),
    'record-penalty': () => recordCustomerPayment(id, 'Denda'),
    'edit-product': () => openEditProduct(id),
    'new-product': openProductModal,
    'new-expense': openExpenseModal,
    'export-orders': () => exportCsv('transaksi-iki-sewa.csv', orderExportRows()),
    'export-equipment': () => exportCsv('data-alat-iki-sewa.csv', productExportRows()),
    'export-finance': () => exportCsv('rekap-keuangan-iki-sewa.csv', financeExportRows()),
    'mark-dp': () => markDpReceived(id),
    'period-info': () => toast('Periode vendor: tanggal 10 sampai tanggal 10 berikutnya.'),
    'return-policy': () => showInfoModal('Aturan denda pengembalian', 'Denda terlambat dihitung 15% dari harga sewa barang per jam. Denda rusak/hilang diisi Finance sesuai barang. Jika sewa per jam pecahan, aturan pembulatan masih perlu disepakati sebelum produksi.'),
  };
  if (actions[action]) actions[action]();
}

function showModal(title, subtitle, body, onSubmit, options = {}) {
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal-backdrop" id="modalBackdrop"><form class="modal ${options.wide ? 'modal-wide' : ''}" id="activeModal">
    <div class="modal-head"><div><h2>${title}</h2><p>${subtitle}</p></div><button type="button" class="modal-close" data-close-modal>×</button></div>
    <div class="modal-body">${body}</div>
    <div class="modal-foot"><button type="button" class="button button-secondary" data-close-modal>Batal</button><button type="submit" class="button button-primary">${options.submitLabel || 'Simpan'}</button></div>
  </form></div>`;
  root.querySelectorAll('[data-close-modal]').forEach(button => button.addEventListener('click', closeModal));
  root.querySelector('#modalBackdrop').addEventListener('click', event => { if (event.target.id === 'modalBackdrop') closeModal(); });
  root.querySelector('#activeModal').addEventListener('submit', async event => {
    event.preventDefault();
    const previousState = state ? structuredClone(state) : null;
    const submitButton = root.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    try {
      if (await onSubmit(event.currentTarget)) closeModal();
    } catch (error) {
      if (previousState) {
        state = previousState;
        renderPage();
      }
      console.error(error);
      toast(`Perubahan gagal disimpan: ${error.message}`);
    } finally {
      submitButton.disabled = false;
    }
  });
  if (options.afterRender) options.afterRender(root);
}

function closeModal() {
  document.getElementById('modalRoot').innerHTML = '';
}

function openOrderModal() {
  let lineIndex = 0;
  const lineMarkup = () => {
    const suggestionsId = `orderProductSuggestions-${lineIndex++}`;
    return `<div class="order-line">
      <div class="field"><label>Nama barang</label><div class="product-search"><input class="line-product-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${suggestionsId}" autocomplete="off" placeholder="Ketik nama barang..." required /><input class="line-product-id" type="hidden" /><div class="product-suggestions" id="${suggestionsId}" role="listbox" hidden></div></div><small class="line-product-hint" aria-live="polite">Ketik untuk mencari barang.</small></div>
      <div class="field"><label>Jumlah</label><input class="line-qty" type="number" min="1" value="1" required disabled /></div>
      <div class="field"><label>Harga sewa IKI</label><input class="line-rent" type="number" min="0" required disabled /></div>
      <div class="field"><label>Harga vendor</label><input class="line-vendor" type="number" min="0" value="" disabled /><small class="line-vendor-hint"></small></div>
      <button class="remove-line" type="button" aria-label="Hapus barang">×</button>
    </div>`;
  };
  const body = `
    <div class="form-grid">
      <div class="field span-2"><label>Pilih pelanggan tersimpan (opsional)</label><select id="knownCustomer"><option value="">Pelanggan baru / isi manual</option>${state.customers.map(customer => `<option value="${escapeHtml(customer.id)}">${escapeHtml(customer.name)} · ${escapeHtml(customer.phone || 'tanpa nomor')}</option>`).join('')}</select></div>
      <div class="field"><label>Nama pelanggan *</label><input name="customer" required placeholder="Nama sesuai identitas" /></div>
      <div class="field"><label>No. WhatsApp *</label><input name="phone" required placeholder="08xxxxxxxxxx" inputmode="tel" /></div>
      <div class="field"><label>Tanggal order *</label><input name="orderDate" type="date" required value="${todayISO()}" /></div>
      <div class="field"><label>Mulai sewa *</label><input name="startDate" type="date" required value="${todayISO()}" /></div>
      <div class="field"><label>Selesai sewa *</label><input name="endDate" type="date" required value="${todayISO()}" /></div>
    </div>
    <div class="line-list-head"><strong>Barang yang disewa</strong><button class="button button-secondary button-small" type="button" id="addOrderLine">＋ Tambah barang</button></div>
    <div id="orderLines">${lineMarkup()}</div>
    <div class="field section-spacer"><label>DP pelanggan (minimal 50% dari total)</label><input name="dpPaid" id="dpPaid" type="number" min="0" required /></div>
    <div class="calc-box"><span>Nilai sewa · DP minimum · Bagian vendor</span><strong id="orderCalc">—</strong></div>
    <div class="inline-note section-spacer">Harga vendor otomatis mengikuti Data Alat jika tersedia. Jika belum tercatat, isi harga vendor untuk order ini. Order baru dikonfirmasi jika DP minimal 50% sudah tercatat.</div>`;
  showModal('Buat penyewaan', 'Isi data pelanggan dan barang yang dipesan.', body, async form => {
    const data = new FormData(form);
    const lines = [...form.querySelectorAll('.order-line')].map(line => {
      const product = state.products.find(item => item.id === line.querySelector('.line-product-id').value);
      return {
        product,
        qty: Number(line.querySelector('.line-qty').value),
        rentPrice: Number(line.querySelector('.line-rent').value),
        vendorRate: Number(line.querySelector('.line-vendor').value) || 0
      };
    });
    const total = lines.reduce((sum, line) => sum + line.rentPrice * line.qty, 0);
    const dp = Number(data.get('dpPaid')) || 0;
    if (!lines.length || lines.some(line => !line.product || line.rentPrice <= 0 || !Number.isInteger(line.qty) || line.qty < 1)) { toast('Pilih barang dari saran, lalu pastikan harga sewa dan jumlah unit valid.'); return false; }
    if (dp < total * .5) { toast('DP minimal 50% dari total sewa.'); return false; }
    if (data.get('endDate') < data.get('startDate')) { toast('Tanggal selesai tidak boleh sebelum tanggal mulai.'); return false; }
    const needed = new Map();
    lines.forEach(line => needed.set(line.product.id, (needed.get(line.product.id) || 0) + line.qty));
    for (const [productId, qty] of needed.entries()) {
      const product = state.products.find(item => item.id === productId);
      if (product.stock == null) {
        const ok = window.confirm(`Stok ${product.name} belum diketahui. Apakah vendor sudah mengonfirmasi ketersediaannya?`);
        if (!ok) return false;
        continue;
      }
      const overlapQty = getReservedProductQty(productId, data.get('startDate'), data.get('endDate'));
      if (overlapQty + qty > product.stock) {
        const available = Math.max(0, product.stock - overlapQty);
        toast(available === 0 ? `${product.name}: barang sudah habis tersewa.` : `Stok ${product.name} tersedia hanya ${available} unit pada tanggal tersebut.`);
        return false;
      }
    }
    const id = `ORD-${String(Date.now()).slice(-6)}`;
    const customer = upsertCustomer(String(data.get('customer')).trim(), String(data.get('phone')).trim());
    const items = lines.map(line => {
      const isVendor = line.product.owner !== 'IKI SEWA';
      return {
        productId: line.product.id, name: line.product.name, owner: line.product.owner,
        qty: line.qty, rentPrice: line.rentPrice, vendorRate: line.vendorRate,
        vendorPaid: !isVendor || !vendorPeriodic(line.product.owner),
        vendorPaidAt: isVendor && !vendorPeriodic(line.product.owner) ? data.get('orderDate') : null
      };
    });
    state.orders.unshift({
      id, customerId: customer.id, customer: String(data.get('customer')).trim(), phone: String(data.get('phone')).trim(),
      orderDate: data.get('orderDate'), startDate: data.get('startDate'), endDate: data.get('endDate'),
      status: 'confirmed', items, total, dpPaid: dp, customerPaid: dp,
      payments: [{ date: data.get('orderDate'), amount: dp, type: 'DP' }],
      returned: false, lateHours: 0, lateFee: 0, damageFee: 0,
      vendorPaid: items.every(item => item.vendorPaid)
    });
    await saveState();
    renderPage();
    toast(`Order ${id} berhasil dicatat.`);
    return true;
  }, { wide: true, submitLabel: 'Simpan order', afterRender: root => {
    root.querySelector('#knownCustomer').addEventListener('change', event => {
      const customer = state.customers.find(item => item.id === event.target.value);
      if (!customer) return;
      root.querySelector('[name="customer"]').value = customer.name;
      root.querySelector('[name="phone"]').value = customer.phone;
    });
    const linesRoot = root.querySelector('#orderLines');
    const dpField = root.querySelector('#dpPaid');
    const startDateField = root.querySelector('[name="startDate"]');
    const endDateField = root.querySelector('[name="endDate"]');
    const getSelectedQty = (productId, excludedLine) => [...linesRoot.querySelectorAll('.order-line')]
      .filter(line => line !== excludedLine && line.querySelector('.line-product-id').value === productId)
      .reduce((sum, line) => sum + (Number(line.querySelector('.line-qty').value) || 0), 0);
    const getAvailability = (product, excludedLine) => product.stock == null
      ? null
      : Math.max(0, Number(product.stock) - getReservedProductQty(product.id, startDateField.value, endDateField.value)
        - getSelectedQty(product.id, excludedLine));
    const updateTotal = () => {
      const lines = [...linesRoot.querySelectorAll('.order-line')];
      const totals = lines.reduce((sum, line) => {
        const qty = Number(line.querySelector('.line-qty').value) || 0;
        sum.rent += (Number(line.querySelector('.line-rent').value) || 0) * qty;
        sum.vendor += (Number(line.querySelector('.line-vendor').value) || 0) * qty;
        return sum;
      }, { rent: 0, vendor: 0 });
      dpField.value = Math.ceil(totals.rent * .5);
      root.querySelector('#orderCalc').textContent = `${rupiah(totals.rent)} · min ${rupiah(Math.ceil(totals.rent * .5))} · vendor ${rupiah(totals.vendor)}`;
    };
    const refreshLines = () => {
      linesRoot.querySelectorAll('.order-line').forEach(line => {
        const product = state.products.find(item => item.id === line.querySelector('.line-product-id').value);
        const qtyField = line.querySelector('.line-qty');
        const hint = line.querySelector('.line-product-hint');
        if (!product) {
          qtyField.disabled = true;
          qtyField.removeAttribute('max');
          qtyField.setCustomValidity('');
          hint.textContent = 'Ketik untuk mencari barang.';
          return;
        }
        const available = getAvailability(product, line);
        qtyField.disabled = available === 0;
        if (available == null) {
          qtyField.removeAttribute('max');
          qtyField.setCustomValidity('');
          hint.textContent = 'Stok belum diketahui; konfirmasi ketersediaan vendor sebelum order.';
        } else {
          qtyField.max = String(available);
          const exceedsStock = available > 0 && Number(qtyField.value) > available;
          qtyField.setCustomValidity(exceedsStock ? `Stok hanya tersedia ${available} unit.` : '');
          hint.textContent = available === 0
            ? 'Barang sudah habis tersewa.'
            : exceedsStock
              ? `Jumlah melebihi stok; tersedia hanya ${available} unit.`
              : `Tersedia ${available} unit pada tanggal sewa ini.`;
        }
      });
      updateTotal();
    };
    const renderSuggestions = line => {
      const searchField = line.querySelector('.line-product-search');
      const suggestions = line.querySelector('.product-suggestions');
      const query = searchField.value.trim().toLowerCase();
      const matches = state.products.filter(product => `${product.name} ${product.owner}`.toLowerCase().includes(query));
      suggestions.innerHTML = matches.length
        ? matches.map(product => {
          const available = getAvailability(product, line);
          const unavailable = available === 0;
          const stockLabel = unavailable
            ? 'Barang sudah habis tersewa'
            : available == null ? 'Stok perlu konfirmasi' : `Tersedia ${available} unit`;
          return `<button type="button" class="product-suggestion ${unavailable ? 'is-unavailable' : ''}" role="option" aria-disabled="${unavailable}" data-product-choice="${escapeHtml(product.id)}" ${unavailable ? 'disabled' : ''}><span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.owner)}</small></span><span class="suggestion-stock">${stockLabel}</span></button>`;
        }).join('')
        : '<div class="product-suggestion-empty">Barang tidak ditemukan.</div>';
      suggestions.hidden = false;
      searchField.setAttribute('aria-expanded', 'true');
    };
    const attachLine = line => {
      const searchField = line.querySelector('.line-product-search');
      const productIdField = line.querySelector('.line-product-id');
      const suggestions = line.querySelector('.product-suggestions');
      const rentField = line.querySelector('.line-rent');
      const vendorField = line.querySelector('.line-vendor');
      const vendorHint = line.querySelector('.line-vendor-hint');
      const qtyField = line.querySelector('.line-qty');
      const closeSuggestions = () => {
        suggestions.hidden = true;
        searchField.setAttribute('aria-expanded', 'false');
      };
      const selectProduct = product => {
        const available = getAvailability(product, line);
        if (available === 0) return;
        productIdField.value = product.id;
        searchField.value = product.name;
        rentField.disabled = false;
        rentField.value = product.price == null ? '' : product.price;
        qtyField.disabled = false;
        qtyField.value = '1';
        const vendorRate = Number(product.vendorRate);
        const isIkiOwned = product.owner === 'IKI SEWA';
        const hasVendorRate = !isIkiOwned && Number.isFinite(vendorRate) && vendorRate > 0;
        vendorField.disabled = isIkiOwned || hasVendorRate;
        vendorField.required = !isIkiOwned && !hasVendorRate;
        vendorField.value = isIkiOwned ? 0 : hasVendorRate ? vendorRate : '';
        vendorHint.textContent = isIkiOwned
          ? 'Tidak ada biaya vendor untuk barang milik IKI SEWA.'
          : hasVendorRate
            ? 'Harga terisi otomatis dari Data Alat.'
            : 'Harga vendor belum tercatat; isi manual untuk order ini.';
        refreshLines();
        searchField.focus();
        closeSuggestions();
      };
      const chooseSuggestion = choice => {
        const product = state.products.find(item => item.id === choice?.dataset.productChoice);
        if (product) selectProduct(product);
      };
      searchField.addEventListener('focus', () => renderSuggestions(line));
      searchField.addEventListener('input', () => {
        const product = state.products.find(item => item.id === productIdField.value);
        if (product && searchField.value.trim().toLowerCase() !== product.name.toLowerCase()) {
          productIdField.value = '';
          rentField.value = '';
          rentField.disabled = true;
          vendorField.value = '';
          vendorField.disabled = true;
          vendorField.required = false;
          qtyField.value = '1';
        }
        refreshLines();
        renderSuggestions(line);
      });
      searchField.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown') {
          if (suggestions.hidden) renderSuggestions(line);
          const firstChoice = suggestions.querySelector('button:not(:disabled)');
          if (firstChoice) { event.preventDefault(); firstChoice.focus(); }
        } else if (event.key === 'Enter' && !suggestions.hidden && searchField.value.trim()) {
          const choices = [...suggestions.querySelectorAll('button:not(:disabled)')];
          const exactMatch = choices.find(choice => choice.querySelector('strong').textContent.toLowerCase() === searchField.value.trim().toLowerCase());
          if (exactMatch || choices[0]) {
            event.preventDefault();
            chooseSuggestion(exactMatch || choices[0]);
          }
        }
      });
      searchField.addEventListener('blur', () => window.setTimeout(closeSuggestions, 120));
      suggestions.addEventListener('click', event => {
        const choice = event.target.closest('[data-product-choice]');
        if (!choice || choice.disabled) return;
        chooseSuggestion(choice);
      });
      suggestions.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          searchField.focus();
          closeSuggestions();
          return;
        }
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        const choices = [...suggestions.querySelectorAll('button:not(:disabled)')];
        const currentIndex = choices.indexOf(document.activeElement);
        const nextIndex = event.key === 'ArrowDown'
          ? Math.min(choices.length - 1, currentIndex + 1)
          : Math.max(0, currentIndex - 1);
        if (choices[nextIndex]) { event.preventDefault(); choices[nextIndex].focus(); }
      });
      [rentField, vendorField].forEach(field => field.addEventListener('input', updateTotal));
      qtyField.addEventListener('input', refreshLines);
      line.querySelector('.remove-line').addEventListener('click', () => {
        if (linesRoot.querySelectorAll('.order-line').length === 1) { toast('Order harus memiliki minimal satu barang.'); return; }
        line.remove(); refreshLines();
      });
    };
    const updateDateRange = () => {
      endDateField.min = startDateField.value;
      if (endDateField.value < startDateField.value) endDateField.value = startDateField.value;
      refreshLines();
      linesRoot.querySelectorAll('.order-line').forEach(line => {
        if (!line.querySelector('.product-suggestions').hidden) renderSuggestions(line);
      });
    };
    startDateField.addEventListener('change', updateDateRange);
    endDateField.addEventListener('change', updateDateRange);
    updateDateRange();
    root.querySelector('#addOrderLine').addEventListener('click', () => {
      const holder = document.createElement('div');
      holder.innerHTML = lineMarkup();
      const line = holder.firstElementChild;
      linesRoot.appendChild(line);
      attachLine(line);
      refreshLines();
    });
    linesRoot.querySelectorAll('.order-line').forEach(attachLine);
    refreshLines();
  }});
}

function openCustomerModal(id) {
  if (currentRole !== 'admin') return;
  const customer = id ? state.customers.find(item => item.id === id) : null;
  if (id && !customer) return;
  const body = `<div class="form-grid">
    <div class="field span-2"><label>Nama pelanggan *</label><input name="name" required value="${escapeHtml(customer?.name || '')}" /></div>
    <div class="field span-2"><label>No. WhatsApp *</label><input name="phone" required inputmode="tel" value="${escapeHtml(customer?.phone || '')}" placeholder="08xxxxxxxxxx" /></div>
    </div><div class="inline-note section-spacer">Perubahan profil tidak mengubah nama atau nomor yang sudah tersimpan pada nota dan transaksi lama.</div>`;
  showModal(customer ? 'Ubah profil pelanggan' : 'Tambah pelanggan', 'Simpan kontak untuk memudahkan transaksi berikutnya.', body, async form => {
    const values = new FormData(form);
    const name = String(values.get('name') || '').trim();
    const phone = String(values.get('phone') || '').trim();
    if (!name || !phone) return false;
    const normalized = normalizePhone(phone);
    const duplicate = state.customers.find(item => item.id !== customer?.id && normalized.length >= 8 && normalizePhone(item.phone) === normalized);
    if (duplicate) {
      toast(`Nomor ini sudah terdaftar untuk ${duplicate.name}.`);
      return false;
    }
    if (customer) {
      customer.name = name;
      customer.phone = phone;
    } else {
      state.customers.push({ id: `CUS-${Date.now()}`, name, phone });
    }
    await saveState(); renderPage(); toast(customer ? 'Profil pelanggan diperbarui.' : 'Pelanggan berhasil ditambahkan.'); return true;
  });
}

function markDpReceived(id) {
  const order = state.orders.find(item => item.id === id);
  if (!order) return;
  const minimumDpDue = Math.max(0, Math.ceil(order.total * .5 - getRentalReceipts(order)));
  const rentalRemaining = Math.max(0, getOrderSale(order) - getRentalReceipts(order));
  showModal('Catat DP pelanggan', `Order ${order.id} · kekurangan DP minimum ${rupiah(minimumDpDue)}.`, `
    <div class="form-grid"><div class="field"><label>Total sewa</label><input value="${rupiah(order.total)}" disabled /></div>
    <div class="field"><label>DP yang diterima *</label><input name="dp" type="number" min="${minimumDpDue}" max="${rentalRemaining}" value="${minimumDpDue}" required /></div></div>
    <div class="inline-note section-spacer">Setelah DP minimal 50% tercatat, status order menjadi terkonfirmasi dan stok dapat dijadwalkan.</div>`, async form => {
    const amount = Number(new FormData(form).get('dp'));
    if (amount < minimumDpDue || amount > rentalRemaining) { toast('Jumlah DP harus memenuhi minimum dan tidak melebihi sisa sewa.'); return false; }
    if (amount > 0) order.payments = [...getCustomerPayments(order), { date: todayISO(), amount, type: 'DP' }];
    order.dpPaid = getRentalReceipts(order);
    order.customerPaid = getCustomerReceipts(order);
    order.status = 'confirmed';
    order.items.forEach(item => {
      if (item.owner !== 'IKI SEWA' && !vendorPeriodic(item.owner)) {
        item.vendorPaid = true;
        item.vendorPaidAt = todayISO();
      }
    });
    order.vendorPaid = order.items.every(item => item.owner === 'IKI SEWA' || item.vendorPaid);
    await saveState(); renderPage(); toast('DP dicatat dan order dikonfirmasi.'); return true;
  });
}

function recordCustomerPayment(id, requestedType = '') {
  recordCustomerPaymentForType(id, requestedType);
}

function recordCustomerPaymentForType(id, requestedType) {
  if (!['admin', 'finance'].includes(currentRole)) return;
  const order = state.orders.find(item => item.id === id);
  if (!order) return;
  const rentalRemaining = Math.max(0, getOrderSale(order) - getRentalReceipts(order));
  const penaltyRemaining = getPenaltyBalance(order);
  const defaultType = requestedType || (rentalRemaining > 0 ? 'Pembayaran' : 'Denda');
  const initialRemaining = defaultType === 'Denda' ? penaltyRemaining : rentalRemaining;
  if (initialRemaining <= 0) { toast('Tidak ada tagihan untuk jenis pembayaran ini.'); return; }
  const typeControl = requestedType
    ? `<div class="field"><label>Jenis pembayaran</label><input value="Denda pengembalian" disabled /><input name="type" type="hidden" value="Denda" /></div>`
    : `<div class="field"><label>Jenis pembayaran</label><select name="type" id="paymentType"><option value="Pembayaran">Pembayaran sewa · sisa ${rupiah(rentalRemaining)}</option>${penaltyRemaining > 0 ? `<option value="Denda">Pembayaran denda · sisa ${rupiah(penaltyRemaining)}</option>` : ''}</select></div>`;
  showModal(defaultType === 'Denda' ? 'Catat pembayaran denda' : 'Catat pembayaran pelanggan', `${order.id} · sisa ${defaultType === 'Denda' ? 'denda' : 'sewa'} ${rupiah(initialRemaining)}.`, `
    <div class="form-grid"><div class="field"><label>Tanggal pembayaran</label><input name="date" type="date" value="${todayISO()}" required /></div>
    ${typeControl}
    <div class="field span-2"><label>Jumlah diterima</label><input name="amount" id="paymentAmount" type="number" min="1" max="${initialRemaining}" value="${initialRemaining}" required /></div></div>
    <div class="inline-note section-spacer">Pembayaran sewa dan pembayaran denda dicatat terpisah agar rekap denda menunjukkan nilai terbayar dan sisanya.</div>`, async form => {
    const values = new FormData(form);
    const type = String(values.get('type') || 'Pembayaran');
    const remaining = type === 'Denda' ? getPenaltyBalance(order) : Math.max(0, getOrderSale(order) - getRentalReceipts(order));
    const amount = Number(values.get('amount'));
    if (amount <= 0 || amount > remaining) { toast('Jumlah pembayaran melebihi sisa tagihan.'); return false; }
    order.payments = [...(order.payments || getCustomerPayments(order)), { date: values.get('date'), amount, type }];
    order.customerPaid = getCustomerReceipts(order);
    order.paymentStatus = getOrderBalance(order) === 0 ? 'paid' : 'partial';
    await saveState(); renderPage(); toast('Pembayaran pelanggan dicatat.'); return true;
  }, { afterRender: root => {
    const paymentType = root.querySelector('#paymentType');
    if (!paymentType) return;
    paymentType.addEventListener('change', () => {
      const remaining = paymentType.value === 'Denda' ? getPenaltyBalance(order) : rentalRemaining;
      const amount = root.querySelector('#paymentAmount');
      amount.max = String(remaining);
      amount.value = String(remaining);
    });
  }});
}

function settleVendorOrder(id) {
  if (currentRole !== 'finance') return;
  const order = state.orders.find(item => item.id === id);
  if (!order) return;
  const dueItems = order.items.filter(item => item.owner !== 'IKI SEWA' && vendorPeriodic(item.owner) && !(item.vendorPaid ?? order.vendorPaid));
  const total = dueItems.reduce((sum, item) => sum + Number(item.vendorRate) * Number(item.qty), 0);
  if (!total) { toast('Tidak ada tagihan vendor berkala yang perlu dilunasi.'); return; }
  showModal('Catat pelunasan vendor', `${order.id} · ${dueItems.map(item => item.owner).filter((value, index, list) => list.indexOf(value) === index).join(', ')}`, `
    <div class="calc-box"><span>Total pembayaran vendor</span><strong>${rupiah(total)}</strong></div>
    <div class="field section-spacer"><label>Tanggal dibayar</label><input name="date" type="date" value="${todayISO()}" required /></div>
    <div class="inline-note section-spacer">Siklus rekap vendor mengikuti tanggal 10–10. Pembayaran langsung vendor lain dicatat saat order dan tidak masuk pelunasan ini.</div>`, async form => {
    const date = new FormData(form).get('date');
    dueItems.forEach(item => { item.vendorPaid = true; item.vendorPaidAt = date; });
    order.vendorPaid = order.items.every(item => item.owner === 'IKI SEWA' || item.vendorPaid);
    state.settlements.push({ id: `SET-${Date.now()}`, orderId: order.id, date, vendorNames: [...new Set(dueItems.map(item => item.owner))], amount: total });
    await saveState(); renderPage(); toast('Pelunasan vendor berhasil dicatat.'); return true;
  });
}

function printOrderNote(id) {
  const order = state.orders.find(item => item.id === id);
  if (!order) return;
  const popup = window.open('', '_blank', 'width=760,height=760');
  if (!popup) { toast('Izinkan pop-up browser untuk mencetak nota.'); return; }
  const rows = order.items.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.name)}<small>${escapeHtml(item.owner)}</small></td><td>${item.qty}</td><td>${rupiah(item.rentPrice)}</td><td>${rupiah(item.rentPrice * item.qty)}</td></tr>`).join('');
  popup.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Nota ${escapeHtml(order.id)}</title><style>body{font:14px Arial,sans-serif;color:#1b2740;max-width:760px;margin:36px auto;padding:0 24px}header{display:flex;align-items:center;gap:14px;border-bottom:2px solid #25356d;padding-bottom:18px}img{width:58px;height:58px;object-fit:cover;border-radius:10px}h1{font-size:20px;margin:0}p{color:#69758a;margin:5px 0}table{width:100%;border-collapse:collapse;margin:22px 0}th,td{text-align:left;padding:11px 8px;border-bottom:1px solid #e8ebf0;font-size:12px}th{color:#7f899a;text-transform:uppercase;font-size:10px}.right{text-align:right}.total{font-weight:bold;font-size:16px}.box{padding:14px;background:#f5f6fb;border-radius:8px;line-height:1.8}.foot{margin-top:30px;text-align:center;color:#8791a0;font-size:11px}@media print{button{display:none}}</style></head><body>
    <header><img src="./Logo IKI SEWA.jpeg" alt=""><div><h1>IKI SEWA</h1><p>Nota Transaksi Penyewaan</p></div><div style="margin-left:auto;text-align:right"><strong>${escapeHtml(order.id)}</strong><p>${dateLabel(order.orderDate)}</p></div></header>
    <div class="box"><strong>Pelanggan:</strong> ${escapeHtml(order.customer)}<br><strong>WhatsApp:</strong> ${escapeHtml(order.phone || '—')}<br><strong>Periode sewa:</strong> ${dateLabel(order.startDate)} – ${dateLabel(order.endDate)}</div>
    <table><thead><tr><th>No</th><th>Barang</th><th>Qty</th><th>Harga</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="right">Total sewa: ${rupiah(getOrderSale(order))}</p><p class="right">Denda keterlambatan: ${rupiah(order.lateFee || 0)}</p><p class="right">Denda rusak / hilang: ${rupiah(order.damageFee || 0)}</p><p class="right total">Total tagihan: ${rupiah(getOrderSale(order) + getPenaltyAmount(order))}</p><p class="right">Pembayaran sewa: ${rupiah(getRentalReceipts(order))}</p><p class="right">Pembayaran denda: ${rupiah(getPenaltyReceipts(order))}</p><p class="right total">Sisa tagihan: ${rupiah(getOrderBalance(order))}</p>
    <div class="box"><strong>Ketentuan:</strong><br>DP minimal 50% untuk konfirmasi order. Barang wajib dikembalikan sesuai jadwal dan dalam kondisi lengkap. Keterlambatan dikenakan denda sesuai kebijakan IKI SEWA.</div>
    <div class="foot">Terima kasih telah menggunakan layanan IKI SEWA.</div><script>window.onload=()=>window.print()</script></body></html>`);
  popup.document.close();
}

function openReturnModal(id) {
  const order = state.orders.find(item => item.id === id);
  if (!order) return;
  if (!hasRecordedRentalPayment(order)) {
    toast('Catat pembayaran terlebih dahulu sebelum mengajukan pengembalian.');
    return;
  }
  const totalRental = getOrderSale(order);
  const returnRows = order.items.map((item, index) => `<div class="return-item">
    <div><strong>${escapeHtml(item.name)} ×${item.qty}</strong><small>${escapeHtml(item.owner)} · barang rusak/hilang tidak tersedia untuk disewa</small></div>
    <div class="field"><label>Hilang</label><input name="lost-${index}" type="number" min="0" max="${item.qty}" value="${item.lostQty || 0}" /></div>
    <div class="field"><label>Rusak</label><input name="damaged-${index}" type="number" min="0" max="${item.qty}" value="${item.damagedQty || 0}" /></div>
  </div>`).join('');
  const body = `
    <div class="inline-note"><strong>${escapeHtml(order.id)} · ${escapeHtml(order.customer)}</strong><br/>${escapeHtml(order.items.map(item => `${item.name} ×${item.qty}`).join(', '))} · Batas kembali ${dateLabel(order.endDate)}</div>
    <div class="return-items">${returnRows}</div>
    <div class="form-grid section-spacer">
      <div class="field"><label>Tanggal pengembalian *</label><input name="returnDate" type="date" value="${todayISO()}" ${order.startDate ? `min="${escapeHtml(order.startDate)}"` : ''} required /></div>
      <div class="field"><label>Jam terlambat</label><input name="lateHours" type="number" min="0" step="1" value="0" id="lateHours" /></div>
      <div class="field"><label>Denda rusak / hilang (diisi Finance)</label><input name="damageFee" type="number" min="0" value="0" ${currentRole !== 'finance' ? 'disabled' : ''} /></div>
      <div class="field span-2"><label>Kondisi / catatan pengembalian</label><textarea name="condition" placeholder="Contoh: lengkap dan kondisi baik"></textarea></div>
    </div>
    <div class="calc-box"><span>Denda terlambat otomatis · 15% harga sewa per jam</span><strong id="lateCalc">${rupiah(0)}</strong></div>
    ${currentRole !== 'finance' ? '<div class="inline-note section-spacer">Denda barang rusak/hilang hanya dapat diisi Finance; Admin dapat mencatat kondisi dan jumlah barang kembali.</div>' : ''}`;
  showModal('Catat pengembalian', 'Periksa jumlah dan kondisi barang sebelum menyelesaikan order.', body, async form => {
    const values = new FormData(form);
    const hours = Number(values.get('lateHours')) || 0;
    const returnDate = String(values.get('returnDate') || '');
    const damageFee = currentRole === 'finance' ? Number(values.get('damageFee')) || 0 : 0;
    if (!returnDate || (order.startDate && returnDate < order.startDate)) {
      toast('Tanggal pengembalian tidak boleh sebelum tanggal mulai sewa.');
      return false;
    }
    const stockChanges = order.items.map((item, index) => {
      const lost = Number(values.get(`lost-${index}`)) || 0;
      const damaged = Number(values.get(`damaged-${index}`)) || 0;
      if (lost + damaged > Number(item.qty)) return null;
      return { item, lost, damaged };
    });
    if (stockChanges.some(change => !change)) { toast('Jumlah rusak dan hilang tidak boleh melebihi jumlah barang yang disewa.'); return false; }
    const lateFee = Math.ceil(totalRental * .15 * hours);
    order.returned = true;
    order.status = 'returned';
    order.returnDate = returnDate;
    order.lateHours = hours;
    order.lateFee = lateFee;
    order.damageFee = damageFee;
    order.returnCondition = String(values.get('condition') || 'Baik');
    stockChanges.forEach(({ item, lost, damaged }) => {
      item.lostQty = lost;
      item.damagedQty = damaged;
      const product = state.products.find(entry => entry.id === item.productId);
      if (product && product.stock != null) product.stock = Math.max(0, product.stock - lost - damaged);
    });
    await saveState(); renderPage(); toast('Pengembalian berhasil dicatat.'); return true;
  }, { afterRender: root => {
    const hours = root.querySelector('#lateHours');
    const update = () => root.querySelector('#lateCalc').textContent = rupiah(Math.ceil(totalRental * .15 * Number(hours.value || 0)));
    hours.addEventListener('input', update);
    update();
  }});
}

function openDamageFeeModal(id) {
  if (currentRole !== 'finance') return;
  const order = state.orders.find(item => item.id === id);
  if (!order) return;
  showModal('Atur denda barang', `${order.id} · ${order.customer}`, `
    <div class="inline-note">${escapeHtml(order.returnCondition || 'Kondisi belum dicatat')}<br/>${escapeHtml(order.items.map(item => `${item.name}: ${item.lostQty || 0} hilang, ${item.damagedQty || 0} rusak`).join(' · '))}</div>
    <div class="field section-spacer"><label>Denda kerusakan / kehilangan *</label><input name="fee" type="number" min="0" value="${Number(order.damageFee) || 0}" required /></div>
    <div class="field section-spacer"><label>Alasan / catatan</label><textarea name="reason" placeholder="Dasar penetapan denda"></textarea></div>`, async form => {
    const values = new FormData(form);
    order.damageFee = Number(values.get('fee')) || 0;
    order.damageNote = String(values.get('reason') || '').trim();
    await saveState(); renderPage(); toast('Denda barang diperbarui.'); return true;
  });
}

function openProductModal() {
  const body = `<div class="form-grid">
    <div class="field"><label>Nama barang *</label><input name="name" required /></div>
    <div class="field"><label>Kategori</label><input name="category" placeholder="Contoh: Outdoor, Audio" /></div>
    <div class="field"><label>Pemilik *</label><select name="owner"><option>IKI SEWA</option>${state.vendors.map(vendor => `<option>${escapeHtml(vendor)}</option>`).join('')}</select></div>
    <div class="field"><label>Stok diketahui</label><input name="stock" type="number" min="0" placeholder="Kosongkan jika belum diketahui" /></div>
    <div class="field"><label>Harga sewa IKI</label><input name="price" type="number" min="0" placeholder="Kosongkan jika perlu konfirmasi" /></div>
    <div class="field"><label>Harga vendor</label><input name="vendorRate" type="number" min="0" value="0" /></div>
    <div class="field span-2"><label>Catatan</label><textarea name="note"></textarea></div>
    </div><div class="inline-note section-spacer">Untuk barang baru tanpa harga, biarkan harga kosong. Sistem akan menandainya menunggu konfirmasi dan tidak memasukkannya ke pilihan order.</div>`;
  showModal('Tambah data alat', 'Masukkan barang baru dan tetapkan pemiliknya.', body, async form => {
    const values = new FormData(form);
    const name = String(values.get('name')).trim();
    if (!name) return false;
    const owner = String(values.get('owner'));
    state.products.unshift(makeProduct(`item-${Date.now()}`, name, owner, values.get('price') === '' ? null : Number(values.get('price')), values.get('stock') === '' ? null : Number(values.get('stock')), Number(values.get('vendorRate')) || 0, { category: values.get('category'), note: values.get('note') }));
    await saveState(); renderPage(); toast('Barang ditambahkan ke Data Alat.'); return true;
  }, { wide: true });
}

function openEditProduct(id) {
  const product = state.products.find(item => item.id === id);
  if (!product || currentRole !== 'admin') return;
  const body = `<div class="form-grid">
    <div class="field"><label>Nama barang</label><input value="${escapeHtml(product.name)}" disabled /></div>
    <div class="field"><label>Pemilik</label><input value="${escapeHtml(product.owner)}" disabled /></div>
    <div class="field"><label>Stok diketahui</label><input name="stock" type="number" min="0" value="${product.stock ?? ''}" placeholder="Kosongkan jika belum diketahui" /></div>
    <div class="field"><label>Harga sewa IKI</label><input name="price" type="number" min="0" value="${product.price ?? ''}" placeholder="Kosongkan jika belum disepakati" /></div>
    <div class="field"><label>Harga vendor</label><input name="vendorRate" type="number" min="0" value="${product.vendorRate || 0}" ${product.owner === 'IKI SEWA' ? 'disabled' : ''} /></div>
    <div class="field"><label>Catatan</label><input name="note" value="${escapeHtml(product.note || '')}" /></div>
    <div class="field span-2"><label><input name="confirmed" type="checkbox" value="yes" style="width:auto;margin-right:7px" ${product.priceReview ? '' : 'checked'} /> Harga sudah dikonfirmasi</label><small>Centang setelah harga/varian cocok dengan daftar yang disetujui.</small></div>
    </div>`;
  showModal('Ubah data alat', 'Perubahan stok dan harga berlaku untuk order berikutnya.', body, async form => {
    const values = new FormData(form);
    product.stock = values.get('stock') === '' ? null : Number(values.get('stock'));
    product.price = values.get('price') === '' ? null : Number(values.get('price'));
    product.vendorRate = Number(values.get('vendorRate')) || 0;
    product.note = String(values.get('note') || '').trim();
    product.priceReview = values.get('confirmed') !== 'yes';
    await saveState(); renderPage(); toast('Data alat diperbarui.'); return true;
  });
}

function openExpenseModal() {
  const ownProducts = state.products.filter(product => product.owner === 'IKI SEWA');
  const body = `<div class="form-grid">
    <div class="field"><label>Tanggal *</label><input name="date" type="date" value="${todayISO()}" required /></div>
    <div class="field"><label>Kategori *</label><select name="category"><option>Operasional</option><option>Pembelian stok</option><option>Perawatan</option><option>Lainnya</option></select></div>
    <div class="field span-2"><label>Uraian *</label><input name="description" required placeholder="Contoh: bensin pengantaran / pembelian meja" /></div>
    <div class="field"><label>Jumlah *</label><input name="amount" type="number" min="1" required /></div>
    <div class="field"><label>Status pembayaran</label><select name="paid"><option value="true">Sudah dibayar</option><option value="false">Belum dibayar</option></select></div>
    <div class="field"><label>Barang IKI SEWA yang dibeli (opsional)</label><select name="productId"><option value="">Tidak menambah stok barang</option>${ownProducts.map(product => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Jumlah unit yang ditambahkan</label><input name="quantity" type="number" min="1" value="1" /></div>
    </div><div class="inline-note section-spacer">Jika pembelian menambah barang sewaan, catat juga jumlah stoknya di Data Alat. Pembayaran vendor atas order sewa tidak dimasukkan lagi sebagai biaya umum.</div>`;
  showModal('Catat pengeluaran', 'Pengeluaran non-sewa dipisahkan dari pembayaran vendor order.', body, async form => {
    const values = new FormData(form);
    const productId = values.get('productId');
    const product = state.products.find(item => item.id === productId);
    const quantity = Number(values.get('quantity')) || 0;
    if (values.get('category') === 'Pembelian stok' && productId && (!product || quantity < 1)) {
      toast('Pilih barang dan jumlah unit yang valid untuk menambah stok.');
      return false;
    }
    state.expenses.unshift({ id: `EXP-${Date.now()}`, date: values.get('date'), category: values.get('category'), description: String(values.get('description')).trim(), amount: Number(values.get('amount')), paid: values.get('paid') === 'true' });
    if (values.get('category') === 'Pembelian stok' && product) product.stock = Number(product.stock || 0) + quantity;
    await saveState(); renderPage(); toast('Pengeluaran berhasil dicatat.'); return true;
  });
}

function showInfoModal(title, message) {
  showModal(title, 'Informasi sistem', `<div class="inline-note">${escapeHtml(message)}</div>`, () => true, { submitLabel: 'Mengerti' });
}

function productExportRows() {
  return [['Nama Barang', 'Pemilik', 'Harga Sewa IKI', 'Harga Vendor', 'Stok', 'Catatan'], ...state.products.map(product => [product.name, product.owner, product.price ?? '', product.owner === 'IKI SEWA' ? '' : product.vendorRate, product.stock ?? 'Belum diketahui', product.note])];
}

function orderExportRows() {
  return [['ID Order', 'Pelanggan', 'No WhatsApp', 'Tanggal Order', 'Mulai', 'Selesai', 'Barang', 'Pemilik', 'Jumlah', 'Nilai Sewa', 'Denda Terlambat', 'Denda Rusak/Hilang', 'Total Denda', 'Denda Terbayar', 'Sisa Denda', 'Bagian Vendor', 'DP/Pembayaran', 'Sisa Tagihan', 'Status'], ...state.orders.map(order => [order.id, order.customer, order.phone, order.orderDate, order.startDate, order.endDate, order.items.map(item => item.name).join('; '), order.items.map(item => item.owner).join('; '), order.items.reduce((sum, item) => sum + item.qty, 0), getOrderSale(order), Number(order.lateFee) || 0, Number(order.damageFee) || 0, getPenaltyAmount(order), getPenaltyReceipts(order), getPenaltyBalance(order), vendorAmount(order), getCustomerReceipts(order), getOrderBalance(order), order.returned ? 'Selesai' : order.status])];
}

function financeExportRows() {
  const penalties = state.orders.filter(order => getPenaltyAmount(order) > 0);
  return [
    ['Jenis', 'Tanggal', 'Referensi', 'Pelanggan/Vendor/Kategori', 'Nilai', 'Status'],
    ...state.orders.map(order => ['Order sewa', order.orderDate, order.id, order.customer, getOrderSale(order), order.status]),
    ...penalties.map(order => ['Denda pengembalian', order.returnDate || order.endDate, order.id, order.customer, getPenaltyAmount(order), `Terbayar ${getPenaltyReceipts(order)}; sisa ${getPenaltyBalance(order)}`]),
    ...penalties.flatMap(order => getCustomerPayments(order)
      .filter(payment => payment.type === 'Denda')
      .map(payment => ['Pembayaran denda', payment.date, order.id, order.customer, payment.amount, 'Dibayar'])),
    ...state.expenses.map(expense => ['Pengeluaran', expense.date, expense.id, expense.category, expense.amount, expense.paid ? 'Dibayar' : 'Belum dibayar'])
  ];
}

function exportCsv(filename, rows) {
  const csv = rows.map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
  toast('File CSV berhasil diekspor.');
}

document.getElementById('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  showLoginError('');
  if (!supabaseClient) {
    showLoginError('Koneksi autentikasi belum siap. Periksa konfigurasi Supabase dan koneksi internet.');
    return;
  }
  submitButton.disabled = true;
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email: document.getElementById('loginEmail').value.trim(),
      password: document.getElementById('loginPassword').value
    });
    if (error) throw new Error(error.message);
    await loadWorkspace(data.session);
    showLoginError('');
  } catch (error) {
    currentRole = '';
    currentUser = null;
    state = null;
    cloudRevision = null;
    initSession();
    const { error: signOutError } = await supabaseClient.auth.signOut();
    if (signOutError) console.error(`Gagal mengakhiri sesi setelah login gagal: ${signOutError.message}`);
    showLoginError(error.message);
  } finally {
    submitButton.disabled = false;
  }
});

document.getElementById('logoutButton').addEventListener('click', async () => {
  const { error } = await supabaseClient.auth.signOut();
  if (error) {
    toast(`Gagal keluar: ${error.message}`);
    return;
  }
  window.clearInterval(cloudRefreshTimer);
  currentRole = '';
  currentUser = null;
  state = null;
  cloudRevision = null;
  initSession();
});

async function startApp() {
  initSession();
  if (!supabaseClient) {
    showLoginError('Koneksi autentikasi belum siap. Periksa konfigurasi Supabase dan koneksi internet.');
    return;
  }
  try {
    const { data, error } = await supabaseClient.auth.getSession();
    if (error) throw new Error(`Gagal memeriksa sesi login: ${error.message}`);
    if (!data.session) return;
    await loadWorkspace(data.session);
  } catch (loadError) {
    currentRole = '';
    currentUser = null;
    state = null;
    cloudRevision = null;
    initSession();
    const { error: signOutError } = await supabaseClient.auth.signOut();
    showLoginError(signOutError
      ? `${loadError.message} Gagal mengakhiri sesi: ${signOutError.message}`
      : loadError.message);
  }
}

startApp();
