(() => {
  const init = (scope = document) => {
    const roots = scope.matches?.('.kr-rating-badge') ? [scope, ...scope.querySelectorAll('.kr-rating-badge')] : scope.querySelectorAll('.kr-rating-badge');
    roots.forEach((badge) => {
    if (!badge || badge.dataset.initialized === 'true') return;
    badge.dataset.initialized = 'true';
    if (!window.KRReviewsApp?.proxyUrl) { badge.remove(); return; }
    const productId = badge.dataset.productId;
    if (!productId) { badge.remove(); return; }
    const storefrontRoot = window.Shopify?.routes?.root || '/';
    const proxyUrl = window.KRReviewsApp.proxyUrl || `${storefrontRoot}apps/reviews`;
    fetch(`${proxyUrl}?productId=${encodeURIComponent(productId)}`, { headers: { Accept: 'application/json' } })
      .then((response) => {
        if (!response.ok) throw new Error(`Review service returned HTTP ${response.status}.`);
        return response.json();
      })
      .then((result) => {
        const count = Number(result.reviewCount) || 0;
        if (!count) { badge.remove(); return; }
        const rating = Number(result.averageRating) || 0;
        const appearance = result.widgetAppearances?.badge || {};
        badge.style.setProperty('--kr-rating-colour', appearance.starColor || '#FFB400');
        badge.style.setProperty('--kr-rating-text-colour', appearance.textColor || '#303336');
        badge.style.setProperty('--kr-rating-size', `${appearance.fontSize || 14}px`);
        const stars = document.createElement('span');
        stars.className = 'kr-rating-badge__stars';
        stars.textContent = '★'.repeat(Math.round(rating)) + '☆'.repeat(5 - Math.round(rating));
        stars.setAttribute('role', 'img');
        stars.setAttribute('aria-label', badge.dataset.ratingLabel.replace('__RATING__', rating.toFixed(1)));
        const text = document.createElement('span');
        text.className = 'kr-rating-badge__text';
        text.textContent = appearance.showCount === false ? `${rating.toFixed(1)} out of 5` : `${rating.toFixed(1)} out of 5 · ${count} ${count === 1 ? 'review' : 'reviews'}`;
        badge.replaceChildren(stars, text);
        badge.hidden = false;
      })
      .catch((error) => { console.error('Unable to load product rating.', error); badge.remove(); });
    });
  };
  const start = () => {
    if (!window.KRReviewsApp?.proxyUrl) {
      window.addEventListener('kr-reviews:ready', start, { once: true });
      return;
    }
    init();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
  document.addEventListener('shopify:section:load', (event) => init(event.target));
})();
