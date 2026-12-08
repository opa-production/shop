(function () {
  'use strict';

  var CFG = window.SHOP_CONFIG;
  var PRODUCTS = window.SHOP_PRODUCTS;
  var PAYMENT_RETURN_MESSAGE = 'ardena-shop:payment-return';
  var CART_KEY = 'ardena-shop:cart';
  var CUSTOMER_KEY = 'ardena-shop:customer';
  var PENDING_KEY = 'ardena-shop:pending-order';
  var ORDERS_KEY = 'ardena-shop:orders';

  // ---------- small helpers ----------

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function money(n) {
    return CFG.currency + ' ' + Number(n || 0).toLocaleString('en-KE');
  }

  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(window.localStorage.getItem(key) || 'null');
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      return null;
    }
    return null;
  }

  function productById(id) {
    for (var i = 0; i < PRODUCTS.length; i++) if (PRODUCTS[i].id === id) return PRODUCTS[i];
    return null;
  }

  function deliveryById(id) {
    for (var i = 0; i < CFG.delivery.length; i++) if (CFG.delivery[i].id === id) return CFG.delivery[i];
    return CFG.delivery[0];
  }

  function normalizePhone(raw) {
    var d = String(raw || '').replace(/\D/g, '');
    if (d.indexOf('254') === 0) return d;
    if (d.indexOf('0') === 0) return '254' + d.slice(1);
    return '254' + d;
  }

  function validPhone(raw) {
    return /^254(7|1)\d{8}$/.test(normalizePhone(raw));
  }

  function validEmail(raw) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(raw || '').trim());
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  var toastTimer;
  function toast(text) {
    var el = $('#toast');
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 2600);
  }

  // ---------- state ----------

  var state = {
    cart: sanitizeCart(store(CART_KEY)),
    customer: Object.assign(
      { name: '', phone: '', email: '', delivery: CFG.delivery[0].id, town: '', address: '', notes: '' },
      store(CUSTOMER_KEY) || {}
    ),
    payMethod: 'mpesa',
    mpesaPhone: '',
    step: 'cart',
    order: null, // { id, number, total, signature }
    paying: false,
    result: null, // { status, message }
    runId: 0,
  };

  function sanitizeCart(cart) {
    if (!Array.isArray(cart)) return [];
    return cart.filter(function (l) {
      return l && productById(l.id) && l.qty > 0;
    }).map(function (l) {
      return { id: l.id, size: l.size || null, color: l.color || null, qty: Math.min(10, Math.max(1, parseInt(l.qty, 10) || 1)) };
    });
  }

  function saveCart() { store(CART_KEY, state.cart); renderCount(); }
  function saveCustomer() { store(CUSTOMER_KEY, state.customer); }

  function cartCount() {
    return state.cart.reduce(function (n, l) { return n + l.qty; }, 0);
  }

  function subtotal() {
    return state.cart.reduce(function (n, l) { return n + productById(l.id).price * l.qty; }, 0);
  }

  function deliveryFee() { return deliveryById(state.customer.delivery).fee; }
  function total() { return subtotal() + deliveryFee(); }

  function signature() {
    return JSON.stringify([state.cart, state.customer]);
  }

  // ---------- API ----------

  async function request(method, path, body) {
    var res;
    try {
      res = await fetch(CFG.apiBase + path, {
        method: method,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new Error('We could not reach ardena. Check your connection and try again.');
    }
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      var msg = (data && (data.detail || data.message)) || 'Something went wrong. Please try again.';
      if (typeof msg !== 'string') msg = 'Please check your details and try again.';
      throw new Error(msg);
    }
    return data || {};
  }

  var demoOrders = {};

  var api = {
    createOrder: function (payload) {
      if (CFG.demo) {
        var id = 'demo_' + Date.now().toString(36);
        demoOrders[id] = { polls: 0 };
        return sleep(700).then(function () {
          return {
            order_id: id,
            order_number: 'ARD-' + String(Date.now()).slice(-6),
            subtotal: subtotal(),
            delivery_fee: deliveryFee(),
            total: total(),
          };
        });
      }
      return request('POST', '/shop/orders', payload);
    },
    payMpesa: function (orderId, phone) {
      if (CFG.demo) return sleep(800).then(function () { return { status: 'pending' }; });
      return request('POST', '/shop/orders/' + encodeURIComponent(orderId) + '/pay/mpesa', { phone_number: phone });
    },
    payCard: function (orderId, email) {
      if (CFG.demo) return sleep(800).then(function () { return { authorization_url: null, status: 'pending' }; });
      return request('POST', '/shop/orders/' + encodeURIComponent(orderId) + '/pay/card', {
        email: email,
        callback_url: window.location.origin + '/payment-result',
      });
    },
    status: function (orderId) {
      if (CFG.demo) {
        var o = demoOrders[orderId] || (demoOrders[orderId] = { polls: 0 });
        o.polls += 1;
        return Promise.resolve({ status: o.polls >= 2 ? 'completed' : 'pending' });
      }
      return request('GET', '/shop/orders/' + encodeURIComponent(orderId) + '/payment-status');
    },
  };

  // ---------- product grid ----------

  function renderGrid() {
    var grid = $('#grid');
    grid.innerHTML = PRODUCTS.map(function (p) {
      return (
        '<article class="card" data-id="' + esc(p.id) + '">' +
        '<button type="button" class="card-media" data-view="' + esc(p.id) + '" aria-label="View ' + esc(p.name) + '">' +
        '<img src="' + esc(p.thumb) + '" srcset="' + esc(p.thumb) + ' 480w, ' + esc(p.image) + ' 1080w" ' +
        'sizes="(max-width: 640px) 100vw, (max-width: 960px) 50vw, 420px" alt="' + esc(p.name) + '" loading="lazy" width="1080" height="1080" />' +
        '</button>' +
        '<div class="card-body">' +
        '<div class="card-row"><h3>' + esc(p.name) + '</h3><span class="price">' + money(p.price) + '</span></div>' +
        '<button type="button" class="btn btn-dark btn-block add">Add to cart</button>' +
        '</div></article>'
      );
    }).join('');
  }

  function onGridClick(e) {
    var view = e.target.closest('[data-view]');
    if (view) { openViewer(view.getAttribute('data-view')); return; }
    var add = e.target.closest('.add');
    if (!add) return;
    var p = productById(add.closest('.card').getAttribute('data-id'));
    if (p.colors || p.sizes) openViewer(p.id);
    else addToCart(p.id, null, null);
  }

  function addToCart(id, size, color) {
    color = color || null;
    var line = state.cart.find(function (l) { return l.id === id && l.size === size && (l.color || null) === color; });
    if (line) line.qty = Math.min(10, line.qty + 1);
    else state.cart.push({ id: id, size: size, color: color, qty: 1 });
    saveCart();
    var btn = $('#cartButton');
    btn.classList.remove('bump');
    void btn.offsetWidth;
    btn.classList.add('bump');
    openDrawer('cart');
  }

  function renderCount() {
    var n = cartCount();
    var el = $('#cartCount');
    el.textContent = n;
    el.hidden = n === 0;
    $('#cartButton').setAttribute('aria-label', n ? 'Open cart, ' + n + ' items' : 'Open cart');
  }

  // ---------- design viewer ----------

  var viewerReturn = null;

  function openViewer(id) {
    var p = productById(id);
    if (!p) return;
    viewerReturn = document.activeElement;
    var v = $('#viewer');
    $('#viewerImg').src = p.image;
    $('#viewerImg').alt = p.name + ' design';
    $('#viewerName').textContent = p.name;
    $('#viewerPrice').textContent = money(p.price);
    $('#viewerDesc').textContent = p.description;
    $('#viewerOptions').innerHTML = optionGroup('Colour', 'color', p.colors, 0) + optionGroup('Size', 'size', p.sizes, 1);
    $('#viewerShop').setAttribute('data-id', p.id);
    $('#viewerShop').textContent = 'Add to cart';
    v.hidden = false;
    requestAnimationFrame(function () { v.classList.add('is-open'); });
    document.body.classList.add('no-scroll');
    $('#viewerClose').focus();
  }

  function optionGroup(label, kind, values, preselect) {
    if (!values) return '';
    return (
      '<div class="opt-group"><p class="opt-label">' + label + '</p>' +
      '<div class="sizes" role="radiogroup" aria-label="' + label + '">' +
      values.map(function (v, i) {
        var on = i === preselect;
        return '<button type="button" class="size' + (kind === 'color' ? ' color' : '') + (on ? ' is-active' : '') +
          '" role="radio" aria-checked="' + on + '" data-' + kind + '="' + esc(v) + '">' +
          (kind === 'color' ? '<span class="dot dot--' + esc(v.toLowerCase()) + '"></span>' : '') + esc(v) + '</button>';
      }).join('') + '</div></div>'
    );
  }

  function closeViewer() {
    var v = $('#viewer');
    if (v.hidden) return;
    v.classList.remove('is-open');
    document.body.classList.remove('no-scroll');
    setTimeout(function () { v.hidden = true; }, 250);
    if (viewerReturn && viewerReturn.focus) viewerReturn.focus();
  }

  // ---------- drawer ----------

  var lastFocus = null;

  function openDrawer(step) {
    if (step) state.step = step;
    lastFocus = document.activeElement;
    var drawer = $('#drawer');
    $('#backdrop').hidden = false;
    requestAnimationFrame(function () {
      $('#backdrop').classList.add('is-open');
      drawer.classList.add('is-open');
    });
    drawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('no-scroll');
    render();
    setTimeout(function () { drawer.focus(); }, 50);
  }

  function closeDrawer() {
    var drawer = $('#drawer');
    drawer.classList.remove('is-open');
    $('#backdrop').classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('no-scroll');
    setTimeout(function () { $('#backdrop').hidden = true; }, 300);
    if (state.step === 'success') resetAfterSuccess();
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function isOpen() { return $('#drawer').classList.contains('is-open'); }

  function go(step) {
    state.step = step;
    render();
    $('#drawerBody').scrollTop = 0;
  }

  var TITLES = {
    cart: 'Your cart',
    details: 'Delivery details',
    payment: 'Payment',
    processing: 'Payment',
    success: 'Order confirmed',
    failed: 'Payment not completed',
    orders: 'Your orders',
  };

  function render() {
    var step = state.step;
    $('#drawerTitle').textContent = TITLES[step];
    $('#drawerBack').hidden = !(step === 'details' || step === 'payment');

    var order = ['cart', 'details', 'payment'];
    var idx = order.indexOf(step === 'processing' || step === 'failed' ? 'payment' : step);
    var steps = $('#steps');
    steps.hidden = step === 'success' || step === 'orders' || (step === 'cart' && !state.cart.length);
    $all('li', steps).forEach(function (li, i) {
      li.classList.toggle('is-done', i < idx);
      li.classList.toggle('is-current', i === idx);
      if (i === idx) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });

    var views = { orders: viewOrders, cart: viewCart, details: viewDetails, payment: viewPayment, processing: viewProcessing, success: viewSuccess, failed: viewFailed };
    views[step]();
  }

  function summaryRows(opts) {
    opts = opts || {};
    var rows = '<div class="sum-row"><span>Subtotal</span><span>' + money(subtotal()) + '</span></div>';
    if (opts.delivery) {
      var d = deliveryById(state.customer.delivery);
      rows += '<div class="sum-row"><span>' + esc(d.label) + '</span><span>' + (d.fee ? money(d.fee) : 'Free') + '</span></div>';
      rows += '<div class="sum-row sum-total"><span>Total</span><span>' + money(total()) + '</span></div>';
    } else {
      rows += '<p class="sum-note">Delivery is added at the next step.</p>';
    }
    return '<div class="summary">' + rows + '</div>';
  }

  function viewCart() {
    var body = $('#drawerBody');
    var foot = $('#drawerFoot');
    if (!state.cart.length) {
      body.innerHTML =
        '<div class="empty"><p class="empty-title">Your cart is empty</p>' +
        '<p>Pieces you add will show up here.</p>' +
        '<button type="button" class="btn btn-outline" data-action="browse">Browse the collection</button></div>';
      foot.innerHTML = '';
      return;
    }
    body.innerHTML = '<ul class="lines">' + state.cart.map(function (l, i) {
      var p = productById(l.id);
      return (
        '<li class="line">' +
        '<img src="' + esc(p.thumb) + '" alt="" width="72" height="72" />' +
        '<div class="line-main">' +
        '<div class="line-top"><span class="line-name">' + esc(p.name) + '</span>' +
        '<span class="line-price">' + money(p.price * l.qty) + '</span></div>' +
        '<span class="line-meta">' + [l.color ? esc(l.color) : '', l.size ? 'Size ' + esc(l.size) : '', money(p.price) + ' each'].filter(Boolean).join(' · ') + '</span>' +
        '<div class="line-actions">' +
        '<div class="qty" aria-label="Quantity">' +
        '<button type="button" data-action="dec" data-i="' + i + '" aria-label="Remove one">&minus;</button>' +
        '<span aria-live="polite">' + l.qty + '</span>' +
        '<button type="button" data-action="inc" data-i="' + i + '" aria-label="Add one"' + (l.qty >= 10 ? ' disabled' : '') + '>+</button>' +
        '</div>' +
        '<button type="button" class="link-btn" data-action="remove" data-i="' + i + '">Remove</button>' +
        '</div></div></li>'
      );
    }).join('') + '</ul>';
    foot.innerHTML = summaryRows() +
      '<button type="button" class="btn btn-dark btn-block" data-action="to-details">Checkout</button>';
  }

  function viewDetails() {
    var c = state.customer;
    var opts = CFG.delivery.map(function (d) {
      return (
        '<label class="choice">' +
        '<input type="radio" name="delivery" value="' + esc(d.id) + '"' + (c.delivery === d.id ? ' checked' : '') + ' />' +
        '<span class="choice-main"><span class="choice-label">' + esc(d.label) + '</span>' +
        '<span class="choice-note">' + esc(d.note) + '</span></span>' +
        '<span class="choice-price">' + (d.fee ? money(d.fee) : 'Free') + '</span>' +
        '</label>'
      );
    }).join('');
    var needsAddress = deliveryById(c.delivery).needsAddress;

    $('#drawerBody').innerHTML =
      '<form id="detailsForm" class="form" novalidate>' +
      '<fieldset><legend>Contact</legend>' +
      field('name', 'Full name', 'text', c.name, 'autocomplete="name"') +
      field('phone', 'Phone number', 'tel', c.phone, 'autocomplete="tel" inputmode="tel" placeholder="07XX XXX XXX"') +
      field('email', 'Email', 'email', c.email, 'autocomplete="email" placeholder="For your receipt"') +
      '</fieldset>' +
      '<fieldset><legend>Delivery</legend><div class="choices">' + opts + '</div>' +
      '<div class="address" ' + (needsAddress ? '' : 'hidden') + '>' +
      field('town', 'Town', 'text', c.town, 'autocomplete="address-level2"') +
      field('address', 'Street, building or landmark', 'text', c.address, 'autocomplete="street-address"') +
      '</div>' +
      '<label class="field"><span>Notes for delivery (optional)</span>' +
      '<textarea name="notes" rows="2">' + esc(c.notes) + '</textarea></label>' +
      '</fieldset></form>';

    $('#drawerFoot').innerHTML = summaryRows({ delivery: true }) +
      '<button type="button" class="btn btn-dark btn-block" data-action="to-payment">Continue to payment</button>';
  }

  function field(name, label, type, value, extra) {
    return (
      '<label class="field"><span>' + esc(label) + '</span>' +
      '<input name="' + name + '" type="' + type + '" value="' + esc(value) + '" ' + (extra || '') + ' />' +
      '<small class="error" data-error="' + name + '"></small></label>'
    );
  }

  function readDetails() {
    var form = $('#detailsForm');
    if (!form) return;
    var fd = new FormData(form);
    ['name', 'phone', 'email', 'town', 'address', 'notes'].forEach(function (k) {
      if (fd.has(k)) state.customer[k] = String(fd.get(k) || '').trim();
    });
    if (fd.get('delivery')) state.customer.delivery = String(fd.get('delivery'));
    saveCustomer();
  }

  function validateDetails() {
    var c = state.customer;
    var errors = {};
    if (c.name.length < 2) errors.name = 'Enter your full name.';
    if (!validPhone(c.phone)) errors.phone = 'Enter a Kenyan number, like 0712 345 678.';
    if (!validEmail(c.email)) errors.email = 'Enter a valid email address.';
    if (deliveryById(c.delivery).needsAddress) {
      if (!c.town) errors.town = 'Enter your town.';
      if (c.address.length < 3) errors.address = 'Tell us where to deliver.';
    }
    $all('[data-error]').forEach(function (el) {
      var k = el.getAttribute('data-error');
      el.textContent = errors[k] || '';
      var input = el.previousElementSibling;
      if (input) input.setAttribute('aria-invalid', errors[k] ? 'true' : 'false');
    });
    var first = Object.keys(errors)[0];
    if (first) {
      var input = $('#detailsForm [name="' + first + '"]');
      if (input) input.focus();
      return false;
    }
    return true;
  }

  function viewPayment() {
    if (!state.mpesaPhone) state.mpesaPhone = state.customer.phone;
    var m = state.payMethod;
    $('#drawerBody').innerHTML =
      (CFG.demo ? '<p class="demo-note">Demo mode: no money moves and no order is sent.</p>' : '') +
      '<div class="choices pay-choices">' +
      '<label class="choice">' +
      '<input type="radio" name="pay" value="mpesa"' + (m === 'mpesa' ? ' checked' : '') + ' />' +
      '<span class="choice-main"><span class="choice-label">M-Pesa</span>' +
      '<span class="choice-note">Get a payment prompt on your phone</span></span>' +
      '<span class="pay-logo pay-logo--mpesa">M-PESA</span></label>' +
      '<label class="choice">' +
      '<input type="radio" name="pay" value="card"' + (m === 'card' ? ' checked' : '') + ' />' +
      '<span class="choice-main"><span class="choice-label">Card</span>' +
      '<span class="choice-note">Visa or Mastercard, secured by Paystack</span></span>' +
      '<span class="pay-logo">VISA · MC</span></label>' +
      '</div>' +
      (m === 'mpesa'
        ? '<label class="field"><span>M-Pesa number</span>' +
          '<input id="mpesaPhone" type="tel" inputmode="tel" autocomplete="tel" value="' + esc(state.mpesaPhone) + '" />' +
          '<small class="error" data-error="mpesa"></small></label>' +
          '<p class="hint">We will send a prompt to this number. Enter your M-Pesa PIN to pay.</p>'
        : '<p class="hint">You will finish paying on Paystack in a new tab, then come back here. We email your receipt to ' +
          esc(state.customer.email) + '.</p>') +
      '<div class="review">' +
      '<p class="review-title">Delivering to</p>' +
      '<p>' + esc(state.customer.name) + ', ' + esc(state.customer.phone) + '<br />' +
      esc(deliveryAddressText()) + '</p>' +
      '<button type="button" class="link-btn" data-action="to-details">Edit</button>' +
      '</div>' +
      '<p class="error error-block" id="payError" role="alert"></p>';

    $('#drawerFoot').innerHTML = summaryRows({ delivery: true }) +
      '<button type="button" class="btn btn-dark btn-block" data-action="pay"' + (state.paying ? ' disabled' : '') + '>' +
      (state.paying ? '<span class="spinner" aria-hidden="true"></span> Starting payment' : 'Pay ' + money(total())) +
      '</button>';
  }

  function deliveryAddressText() {
    var c = state.customer;
    var d = deliveryById(c.delivery);
    if (!d.needsAddress) return d.label;
    return d.label + ': ' + [c.address, c.town].filter(Boolean).join(', ');
  }

  function viewProcessing() {
    var mpesa = state.payMethod === 'mpesa';
    $('#drawerBody').innerHTML =
      '<div class="status">' +
      '<span class="spinner spinner-lg" aria-hidden="true"></span>' +
      '<p class="status-title">' + (mpesa ? 'Check your phone' : 'Finish paying on Paystack') + '</p>' +
      '<p>' + (mpesa
        ? 'We sent an M-Pesa prompt to ' + esc(formatPhone(state.mpesaPhone)) + '. Enter your PIN to pay ' + money(state.order ? state.order.total : total()) + '.'
        : 'Complete the card payment in the Paystack tab. This page updates on its own when you are done.') + '</p>' +
      (!mpesa && state.cardUrl ? '<a class="link-btn" href="' + esc(state.cardUrl) + '" target="_blank">Open Paystack again</a>' : '') +
      '<p class="status-order">Order ' + esc(state.order ? state.order.number : '') + '</p>' +
      '</div>';
    $('#drawerFoot').innerHTML =
      '<button type="button" class="btn btn-outline btn-block" data-action="cancel-pay">Cancel and change payment</button>';
  }

  function viewSuccess() {
    var o = state.order || {};
    $('#drawerBody').innerHTML =
      '<div class="status status-ok">' +
      '<span class="tick" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></span>' +
      '<p class="status-title">Thank you, ' + esc((state.customer.name || '').split(' ')[0]) + '.</p>' +
      '<p>Your payment of ' + money(o.total) + ' went through. Your order number is <strong>' + esc(o.number) + '</strong>.</p>' +
      '<p>We will call ' + esc(formatPhone(state.customer.phone)) + ' to arrange ' +
      (deliveryById(state.customer.delivery).needsAddress ? 'delivery' : 'pickup') + ', and your receipt is on its way to ' +
      esc(state.customer.email) + '.</p>' +
      '</div>';
    $('#drawerFoot').innerHTML = '<button type="button" class="btn btn-dark btn-block" data-action="done">Continue shopping</button>';
  }

  function viewFailed() {
    var r = state.result || {};
    var msg = r.message ||
      (r.status === 'timeout'
        ? 'We did not get a confirmation in time. If money left your account, call ' + CFG.supportPhone + ' with your order number.'
        : r.status === 'cancelled'
        ? 'The payment was cancelled. Nothing was charged.'
        : 'The payment did not go through. Nothing was charged.');
    $('#drawerBody').innerHTML =
      '<div class="status status-fail">' +
      '<span class="cross" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17" /></svg></span>' +
      '<p class="status-title">Payment not completed</p>' +
      '<p>' + esc(msg) + '</p>' +
      (state.order ? '<p class="status-order">Order ' + esc(state.order.number) + '</p>' : '') +
      '</div>';
    $('#drawerFoot').innerHTML =
      '<button type="button" class="btn btn-dark btn-block" data-action="retry">Try again</button>';
  }

  function formatPhone(raw) {
    var d = normalizePhone(raw);
    return '0' + d.slice(3, 6) + ' ' + d.slice(6, 9) + ' ' + d.slice(9);
  }

  // ---------- checkout flow ----------

  async function ensureOrder() {
    var sig = signature();
    if (state.order && state.order.signature === sig) return state.order;
    var c = state.customer;
    var d = deliveryById(c.delivery);
    var res = await api.createOrder({
      items: state.cart.map(function (l) { return { sku: l.id, size: l.size, color: l.color, quantity: l.qty }; }),
      customer: { name: c.name, phone: normalizePhone(c.phone), email: c.email },
      delivery: {
        method: d.id,
        town: d.needsAddress ? c.town : 'Nakuru',
        address: d.needsAddress ? c.address : '',
        notes: c.notes,
      },
    });
    state.order = {
      id: res.order_id,
      number: res.order_number || res.order_id,
      total: res.total != null ? res.total : total(),
      signature: sig,
    };
    return state.order;
  }

  async function pay() {
    if (state.paying) return;
    var errEl = $('#payError');
    var tab = null;

    if (state.payMethod === 'mpesa') {
      var input = $('#mpesaPhone');
      state.mpesaPhone = input ? input.value.trim() : state.mpesaPhone;
      if (!validPhone(state.mpesaPhone)) {
        $('[data-error="mpesa"]').textContent = 'Enter a valid M-Pesa number, like 0712 345 678.';
        if (input) input.focus();
        return;
      }
    } else if (!CFG.demo) {
      // Open the tab now, inside the click, so pop-up blockers allow it.
      tab = window.open('', '_blank');
      if (tab) tab.document.write('<p style="font-family:sans-serif;padding:2rem">Opening Paystack…</p>');
    }

    state.paying = true;
    viewPayment();
    var runId = ++state.runId;

    try {
      var order = await ensureOrder();
      store(PENDING_KEY, { order: order, method: state.payMethod, customer: state.customer, cart: state.cart });

      if (state.payMethod === 'mpesa') {
        await api.payMpesa(order.id, normalizePhone(state.mpesaPhone));
      } else {
        var res = await api.payCard(order.id, state.customer.email);
        state.cardUrl = res.authorization_url || null;
        if (state.cardUrl) {
          if (tab) tab.location.href = state.cardUrl;
          else { window.location.href = state.cardUrl; return; }
        } else if (tab) {
          tab.close();
        }
      }

      state.paying = false;
      go('processing');
      watch(order.id, runId);
    } catch (e) {
      if (tab) tab.close();
      state.paying = false;
      viewPayment();
      $('#payError').textContent = e.message;
    }
  }

  var wake = null;

  async function watch(orderId, runId) {
    var tries = state.payMethod === 'mpesa' ? CFG.mpesaPollTries : CFG.cardPollTries;
    for (var i = 0; i < tries; i++) {
      await new Promise(function (resolve) {
        var t = setTimeout(resolve, CFG.demo ? 1500 : CFG.pollIntervalMs);
        wake = function () { clearTimeout(t); resolve(); };
      });
      if (runId !== state.runId) return;
      var s;
      try { s = await api.status(orderId); } catch (e) { continue; }
      if (runId !== state.runId) return;
      if (s.status === 'completed' || s.status === 'paid') return finish({ status: 'completed' });
      if (s.status === 'failed' || s.status === 'cancelled') return finish({ status: s.status, message: s.message });
    }
    finish({ status: 'timeout' });
  }

  function finish(result) {
    state.result = result;
    if (result.status === 'completed') {
      store(PENDING_KEY, null);
      saveOrder();
      go('success');
      if (!isOpen()) openDrawer('success');
    } else {
      go('failed');
      if (!isOpen()) openDrawer('failed');
    }
  }

  function saveOrder() {
    var o = state.order || {};
    var list = store(ORDERS_KEY) || [];
    if (list.some(function (x) { return x.number === o.number; })) return;
    list.unshift({
      number: o.number,
      total: o.total,
      date: new Date().toISOString(),
      delivery: deliveryAddressText(),
      items: state.cart.map(function (l) {
        var p = productById(l.id);
        return { name: p.name, thumb: p.thumb, color: l.color, size: l.size, qty: l.qty };
      }),
    });
    store(ORDERS_KEY, list.slice(0, 20));
  }

  function viewOrders() {
    var list = store(ORDERS_KEY) || [];
    var body = $('#drawerBody');
    if (!list.length) {
      body.innerHTML =
        '<div class="empty"><p class="empty-title">No orders yet</p>' +
        '<p>Orders you place on this device show up here.</p>' +
        '<p>Ordered on another phone? Call or WhatsApp <a href="tel:+254707856829">' + esc(CFG.supportPhone) + '</a> with your order number.</p></div>';
    } else {
      body.innerHTML = '<ul class="orders">' + list.map(function (o) {
        var date = new Date(o.date).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
        return (
          '<li class="order">' +
          '<div class="order-head"><span class="order-number">' + esc(o.number) + '</span><span class="order-total">' + money(o.total) + '</span></div>' +
          '<p class="order-meta">Paid ' + esc(date) + ' · ' + esc(o.delivery) + '</p>' +
          '<ul class="order-items">' + (o.items || []).map(function (it) {
            return '<li><img src="' + esc(it.thumb) + '" alt="" width="40" height="40" /><span>' + esc(it.name) +
              (it.qty > 1 ? ' × ' + it.qty : '') + '<small>' + [it.color, it.size ? 'Size ' + it.size : ''].filter(Boolean).map(esc).join(' · ') + '</small></span></li>';
          }).join('') + '</ul></li>'
        );
      }).join('') + '</ul>' +
      '<p class="hint orders-hint">Questions about an order? Call or WhatsApp <a href="tel:+254707856829">' + esc(CFG.supportPhone) + '</a>.</p>';
    }
    $('#drawerFoot').innerHTML = '';
  }

  function resetAfterSuccess() {
    state.cart = [];
    state.order = null;
    state.result = null;
    state.cardUrl = null;
    saveCart();
    state.step = 'cart';
  }

  // Paystack tab reports back
  window.addEventListener('message', function (e) {
    if (e.origin !== window.location.origin) return;
    if (e.data && e.data.type === PAYMENT_RETURN_MESSAGE && wake) wake();
  });

  // Paystack opened in this same tab (pop-up blocked): resume on return
  function resumePending() {
    var params = new URLSearchParams(window.location.search);
    if (!params.has('paid')) return;
    history.replaceState(null, '', window.location.pathname);
    var pending = store(PENDING_KEY);
    if (!pending || !pending.order) return;
    state.order = pending.order;
    state.payMethod = pending.method || 'card';
    if (pending.customer) state.customer = Object.assign(state.customer, pending.customer);
    if (pending.cart) state.cart = sanitizeCart(pending.cart);
    renderCount();
    openDrawer('processing');
    watch(state.order.id, ++state.runId);
  }

  // ---------- events ----------

  function onDrawerClick(e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');
    var i = parseInt(el.getAttribute('data-i'), 10);

    if (action === 'inc') { state.cart[i].qty = Math.min(10, state.cart[i].qty + 1); saveCart(); render(); }
    else if (action === 'dec') {
      state.cart[i].qty -= 1;
      if (state.cart[i].qty < 1) state.cart.splice(i, 1);
      saveCart(); render();
    }
    else if (action === 'remove') { state.cart.splice(i, 1); saveCart(); render(); toast('Removed from cart'); }
    else if (action === 'browse') { closeDrawer(); document.getElementById('products').scrollIntoView({ behavior: 'smooth' }); }
    else if (action === 'to-details') go('details');
    else if (action === 'to-payment') { readDetails(); if (validateDetails()) go('payment'); }
    else if (action === 'pay') pay();
    else if (action === 'cancel-pay') { state.runId++; go('payment'); }
    else if (action === 'retry') { state.result = null; go('payment'); }
    else if (action === 'done') { closeDrawer(); }
  }

  function onDrawerChange(e) {
    if (e.target.name === 'delivery') {
      readDetails();
      $('.address').hidden = !deliveryById(state.customer.delivery).needsAddress;
      $('#drawerFoot .summary').outerHTML = summaryRows({ delivery: true });
    } else if (e.target.name === 'pay') {
      var input = $('#mpesaPhone');
      if (input) state.mpesaPhone = input.value.trim();
      state.payMethod = e.target.value;
      viewPayment();
    }
  }

  function onKey(e) {
    if (!$('#viewer').hidden) {
      if (e.key === 'Escape') closeViewer();
      if (e.key === 'Tab') { e.preventDefault(); var b = $all('#viewer button'); b[(b.indexOf(document.activeElement) + 1) % b.length].focus(); }
      return;
    }
    if (!isOpen()) return;
    if (e.key === 'Escape') { if (state.step !== 'processing') closeDrawer(); return; }
    if (e.key !== 'Tab') return;
    var focusables = $all('button:not([disabled]):not([hidden]), a[href], input, textarea, select', $('#drawer'))
      .filter(function (el) { return el.offsetParent !== null; });
    if (!focusables.length) return;
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function init() {
    renderGrid();
    renderCount();

    $('#grid').addEventListener('click', onGridClick);
    $('#viewerClose').addEventListener('click', closeViewer);
    $('#viewer').addEventListener('click', function (e) { if (e.target.id === 'viewer') closeViewer(); });
    $('#viewerOptions').addEventListener('click', function (e) {
      var opt = e.target.closest('.size');
      if (!opt) return;
      $all('.size', opt.parentNode).forEach(function (b) {
        b.classList.toggle('is-active', b === opt);
        b.setAttribute('aria-checked', String(b === opt));
      });
    });
    $('#viewerShop').addEventListener('click', function () {
      var p = productById($('#viewerShop').getAttribute('data-id'));
      var size = $('#viewerOptions .is-active[data-size]');
      var color = $('#viewerOptions .is-active[data-color]');
      closeViewer();
      addToCart(p.id, size ? size.getAttribute('data-size') : null, color ? color.getAttribute('data-color') : null);
    });
    $('#cartButton').addEventListener('click', function () {
      openDrawer(state.step === 'success' || state.step === 'failed' || state.step === 'processing' ? state.step : 'cart');
    });
    $('#drawerClose').addEventListener('click', closeDrawer);
    $('#ordersButton').addEventListener('click', function () {
      if (state.step === 'processing') { openDrawer('processing'); return; }
      openDrawer('orders');
    });
    $('#backdrop').addEventListener('click', function () { if (state.step !== 'processing') closeDrawer(); });
    $('#drawerBack').addEventListener('click', function () {
      if (state.step === 'details') { readDetails(); go('cart'); }
      else if (state.step === 'payment') go('details');
    });
    $('#drawer').addEventListener('click', onDrawerClick);
    $('#drawer').addEventListener('change', onDrawerChange);
    $('#drawer').addEventListener('submit', function (e) { e.preventDefault(); });
    document.addEventListener('keydown', onKey);

    var header = $('#header');
    var onScroll = function () { header.classList.toggle('is-solid', window.scrollY > 40); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    resumePending();
  }

  init();
})();
