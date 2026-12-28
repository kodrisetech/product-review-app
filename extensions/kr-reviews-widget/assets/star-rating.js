(() => {
  const ratingText = (template, count) => {
    const source = String(template || '{{ n }} review/reviews');
    return source.replace(/\{\{\s*n\s*\}\}\s+([^/]+)\/([^/]+)/i, (_match, singular, plural) => `${count} ${count === 1 ? singular.trim() : plural.trim()}`)
      .replace(/\{\{\s*n\s*\}\}/gi, String(count));
  };

  const applyCustomCss = (css) => {
    const styleId = 'kr-rating-badge-custom-css-product';
    let style = document.getElementById(styleId);
    if (!style) {
      style = document.createElement('style');
      style.id = styleId;
      document.head.append(style);
    }
    const rules = String(css || '').slice(0, 500).match(/([^{}]+)\{([^{}]*)\}/g) || [];
    style.textContent = rules.map((rule) => {
      const [, selector, declarations] = rule.match(/([^{}]+)\{([^{}]*)\}/) || [];
      if (!selector || /@|url\s*\(|expression\s*\(|javascript\s*:/i.test(rule)) return '';
      const scoped = selector.split(',').map((value) => {
        const part = value.trim();
        if (!part || !/^[.#:[\]_*a-zA-Z0-9\s>+~=()-]+$/.test(part)) return '';
        return part.startsWith('.kr-rating-badge') ? part : `.kr-rating-badge ${part}`;
      }).filter(Boolean).join(', ');
      return scoped ? `${scoped} { ${declarations} }` : '';
    }).join('\n');
  };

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
          const rating = Number(result.averageRating) || 0;
          const appearance = result.widgetAppearances?.badge || {};
          const icon = result.widgetAppearances?.branding?.ratingIcon === 'heart' ? ['♥', '♡'] : ['★', '☆'];
          if (appearance.productEnabled === false || (!count && appearance.showWhenNoReviews === false)) { badge.remove(); return; }
          badge.style.setProperty('--kr-rating-colour', appearance.starColor || '#108474');
          badge.style.setProperty('--kr-rating-text-colour', appearance.textColor || '#303336');
          badge.style.setProperty('--kr-rating-size', `${appearance.fontSize || 14}px`);
          const starCount = Math.min(5, Math.max(1, Number(appearance.starCount) || 5));
          const filledCount = count ? Math.round(rating * starCount / 5) : 0;
          const stars = document.createElement('span');
          stars.className = 'kr-rating-badge__stars';
          stars.textContent = icon[0].repeat(filledCount) + icon[1].repeat(starCount - filledCount);
          stars.setAttribute('role', 'img');
          stars.setAttribute('aria-label', badge.dataset.ratingLabel.replace('__RATING__', rating.toFixed(1)));
          const children = [stars];
          if (appearance.textDisplay !== 'stars-only') {
            const text = document.createElement('span');
            text.className = 'kr-rating-badge__text';
            text.textContent = count
              ? `${rating.toFixed(1)} out of 5 · ${ratingText(appearance.reviewText, count)}`
              : String(appearance.noReviewsText || 'No reviews');
            children.push(text);
          }
          badge.replaceChildren(...children);
          applyCustomCss(appearance.customCss);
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
