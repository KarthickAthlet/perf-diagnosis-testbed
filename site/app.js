// start-up work
(function(){ const t = performance.now(); while (performance.now() - t < 20) {} })();
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('add-to-cart').addEventListener('click', () => {
    const t = performance.now(); while (performance.now() - t < 20) {}
    document.getElementById('add-to-cart').textContent = 'Added ✓';
  });
  // v1.7.0 end-to-end test: a banner inserted above the content after load, with no reserved
  // space, so everything below it shifts down
  setTimeout(() => { const b = document.createElement('div'); b.className = 'flash-sale-banner'; b.textContent = 'Flash sale: free delivery on all chairs this week only. Order before Sunday to get it in time.'; document.querySelector('main').prepend(b); }, 1000);
  // the promo slot has reserved space, so this does not shift the page
  setTimeout(() => { const d = document.createElement('div'); d.id = 'promo'; d.textContent = 'Autumn sale: 20% off all chairs'; document.getElementById('promo-slot').appendChild(d); }, 1500);
});
