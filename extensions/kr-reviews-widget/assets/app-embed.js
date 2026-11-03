(() => {
  const config = document.querySelector('[data-kr-reviews-config]');
  if (!config) return;
  window.KRReviewsApp = window.KRReviewsApp || {};
  window.KRReviewsApp.proxyUrl = config.dataset.proxyUrl;
  window.KRReviewsApp.collectionBadges = config.dataset.collectionBadges === 'true';
  window.dispatchEvent(new Event('kr-reviews:ready'));
})();

(() => {
    if (!window.KRReviewsApp?.collectionBadges || window.KRReviewsApp.collectionBadgesInitialized) return;
    window.KRReviewsApp.collectionBadgesInitialized = true;
    const proxyUrl = window.KRReviewsApp.proxyUrl;
    fetch(`${proxyUrl}?appearance=all`, { headers:{ Accept:'application/json' } })
      .then((response) => response.ok ? response.json() : null)
      .then((result) => { window.KRReviewsApp.widgetAppearances = result?.widgetAppearances || {}; start(); })
      .catch(() => start());
    function start() {
    const selectors = 'a[href*="/products/"]';
    const queued = new Map();
    let timer;
    const productHandle = (link) => {
      try {
        const match = new URL(link.href, location.origin).pathname.match(/\/products\/([^/?#]+)/);
        return match?.[1] ? decodeURIComponent(match[1]).toLowerCase() : null;
      } catch { return null; }
    };
    const findCard = (link) => link.closest('li, .card-wrapper, .product-card-wrapper, .grid__item, .card, [class*="product-card"], [class*="product-item"]') || link.parentElement;
    const queueVisibleCards = (scope = document) => {
      scope.querySelectorAll?.(selectors).forEach((link) => {
        const handle = productHandle(link);
        const card = findCard(link);
        if (!handle || !card || card.querySelector(`[data-kr-rating-handle="${CSS.escape(handle)}"]`)) return;
        queued.set(handle, card);
      });
      clearTimeout(timer);
      timer = setTimeout(loadQueuedRatings, 160);
    };
    const loadQueuedRatings = async () => {
      const batch = [...queued.entries()].slice(0, 30);
      batch.forEach(([handle]) => queued.delete(handle));
      if (!batch.length) return;
      try {
        const url = `${window.KRReviewsApp.proxyUrl}?handles=${encodeURIComponent(batch.map(([handle]) => handle).join(','))}`;
        const response = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!response.ok) return;
        const result = await response.json();
        batch.forEach(([handle, card]) => {
          const rating = result.ratings?.[handle];
          if (!rating?.reviewCount || card.querySelector(`[data-kr-rating-handle="${CSS.escape(handle)}"]`)) return;
          const badge = document.createElement('span');
          badge.className = 'kr-collection-rating';
          badge.dataset.krRatingHandle = handle;
          const stars = document.createElement('span');
          stars.className = 'kr-collection-rating__stars';
          stars.textContent = '★'.repeat(Math.round(rating.averageRating)) + '☆'.repeat(5 - Math.round(rating.averageRating));
          stars.setAttribute('aria-label', `${Number(rating.averageRating).toFixed(1)} out of 5 stars`);
          badge.append(stars);
          const label = `${Number(rating.averageRating).toFixed(1)} out of 5`;
          const appearance = window.KRReviewsApp.widgetAppearances?.badge || {};
          badge.style.setProperty('--kr-badge-star-color', appearance.starColor || '#FFB400');
          badge.style.setProperty('--kr-badge-text-color', appearance.textColor || '#303336');
          badge.style.setProperty('--kr-badge-font-size', `${appearance.fontSize || 14}px`);
          badge.append(document.createTextNode(appearance.showCount === false ? label : `${label} · ${rating.reviewCount} ${rating.reviewCount === 1 ? 'review' : 'reviews'}`));
          const title = card.querySelector('.card__heading, .card__title, [class*="product-title"], h2, h3');
          (title || card).insertAdjacentElement('beforeend', badge);
        });
      } catch (error) { console.error('Unable to load collection product ratings.', error); }
      if (queued.size) loadQueuedRatings();
    };
    queueVisibleCards();
    new MutationObserver((changes) => changes.forEach((change) => change.addedNodes.forEach((node) => {
      if (node instanceof Element) queueVisibleCards(node);
    }))).observe(document.documentElement, { childList: true, subtree: true });
    }
  })();
