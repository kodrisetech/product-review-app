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
  fetch(`${proxyUrl}?appearance=all`, { headers: { Accept: 'application/json' } })
    .then((response) => response.ok ? response.json() : null)
    .then((result) => { window.KRReviewsApp.widgetAppearances = result?.widgetAppearances || {}; start(); })
    .catch(() => start());

  const ratingText = (template, count) => String(template || '{{ n }} review/reviews')
    .replace(/\{\{\s*n\s*\}\}\s+([^/]+)\/([^/]+)/i, (_match, one, many) => `${count} ${count === 1 ? one.trim() : many.trim()}`)
    .replace(/\{\{\s*n\s*\}\}/gi, String(count));

  const applyCustomCss = (css) => {
    const styleId = 'kr-rating-badge-custom-css-collection';
    let style = document.getElementById(styleId);
    if (!style) { style = document.createElement('style'); style.id = styleId; document.head.append(style); }
    const rules = String(css || '').slice(0, 500).match(/([^{}]+)\{([^{}]*)\}/g) || [];
    style.textContent += rules.map((rule) => {
      const [, selector, declarations] = rule.match(/([^{}]+)\{([^{}]*)\}/) || [];
      if (!selector || /@|url\s*\(|expression\s*\(|javascript\s*:/i.test(rule)) return '';
      const scoped = selector.split(',').map((value) => {
        const part = value.trim();
        if (!part || !/^[.#:[\]_*a-zA-Z0-9\s>+~=()-]+$/.test(part)) return '';
        return part.startsWith('.kr-collection-rating') ? part : `.kr-collection-rating ${part}`;
      }).filter(Boolean).join(', ');
      return scoped ? `${scoped} { ${declarations} }` : '';
    }).join('\n');
  };

  function start() {
    const appearance = window.KRReviewsApp.widgetAppearances?.badge || {};
    if (appearance.collectionEnabled === false) return;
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
          if (!rating || (!rating.reviewCount && appearance.showWhenNoReviews === false) || card.querySelector(`[data-kr-rating-handle="${CSS.escape(handle)}"]`)) return;
          const count = Number(rating.reviewCount) || 0;
          const score = Number(rating.averageRating) || 0;
          const icon = window.KRReviewsApp.widgetAppearances?.branding?.ratingIcon === 'heart' ? ['♥', '♡'] : ['★', '☆'];
          const starCount = Math.min(5, Math.max(1, Number(appearance.starCount) || 5));
          const filled = count ? Math.round(score * starCount / 5) : 0;
          const badge = document.createElement('span');
          badge.className = 'kr-collection-rating';
          badge.dataset.krRatingHandle = handle;
          badge.style.setProperty('--kr-badge-star-color', appearance.starColor || '#108474');
          badge.style.setProperty('--kr-badge-text-color', appearance.textColor || '#303336');
          badge.style.setProperty('--kr-badge-font-size', `${appearance.fontSize || 14}px`);
          const stars = document.createElement('span');
          stars.className = 'kr-collection-rating__stars';
          stars.textContent = icon[0].repeat(filled) + icon[1].repeat(starCount - filled);
          stars.setAttribute('aria-label', count ? `${score.toFixed(1)} out of 5 stars` : 'No reviews');
          badge.append(stars);
          if (appearance.textDisplay !== 'stars-only') {
            const label = document.createElement('span');
            label.className = 'kr-collection-rating__text';
            label.textContent = count
              ? `${score.toFixed(1)} out of 5 · ${ratingText(appearance.reviewText, count)}`
              : String(appearance.noReviewsText || 'No reviews');
            badge.append(label);
          }
          applyCustomCss(appearance.customCss);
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
