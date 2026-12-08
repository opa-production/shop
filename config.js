// Shop settings. Prices and delivery fees shown here are for display only:
// the API recalculates every order total on the server before charging.
(function () {
  var host = window.location.hostname;
  var params = new URLSearchParams(window.location.search);
  var isLocal = window.location.protocol === 'file:' || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost');

  window.SHOP_CONFIG = {
    apiBase: 'https://api.ardena.xyz/api/v1',

    // Demo mode walks through the whole checkout without calling the API or
    // charging anyone. On by default locally, or with ?demo=1 on any host.
    demo: isLocal || params.get('demo') === '1',

    currency: 'KES',
    supportPhone: '+254 707 856 829',

    delivery: [
      { id: 'pickup', label: 'Pickup in Nakuru', note: 'Collect from the ardena office', fee: 0, needsAddress: false },
      { id: 'nakuru', label: 'Delivery in Nakuru', note: 'Within 2 working days', fee: 250, needsAddress: true },
      { id: 'courier', label: 'Courier across Kenya', note: '2 to 4 working days', fee: 450, needsAddress: true },
    ],

    // Payment status polling, same rhythm as booking.ardena.co.ke
    pollIntervalMs: 3500,
    mpesaPollTries: 40,
    cardPollTries: 120,
  };
})();
