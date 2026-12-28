(() => {
  const init = (scope = document) => {
    const roots = scope.matches?.('.kr-review-popup') ? [scope, ...scope.querySelectorAll('.kr-review-popup')] : scope.querySelectorAll('.kr-review-popup');
    roots.forEach((root) => {
    if (!root || root.dataset.initialized === 'true') return;
    root.dataset.initialized = 'true';
    if (!window.KRReviewsApp?.proxyUrl || !root.dataset.productId) { root.remove(); return; }
    const url = `${window.KRReviewsApp.proxyUrl}?productId=${encodeURIComponent(root.dataset.productId)}`;
    fetch(url, { headers:{ Accept:'application/json' } })
      .then((response) => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
      .then((result) => {
        const review = result.reviews?.[0];
        if (!review) { root.remove(); return; }
        const appearance = result.widgetAppearances?.popup || {};
        root.style.setProperty('--kr-popup-star', appearance.starColor || '#F5A623');
        root.style.setProperty('--kr-popup-text', appearance.textColor || '#202223');
        root.style.setProperty('--kr-popup-card', appearance.cardColor || '#FFFFFF');
        root.style.setProperty('--kr-popup-accent', appearance.accentColor || '#008060');
        root.classList.remove('kr-review-popup--left', 'kr-review-popup--right');
        const placement = appearance.position === 'left' ? 'left' : 'right';
        root.classList.add(`kr-review-popup--${placement}`);
        root.style.setProperty(placement, '16px', 'important');
        root.style.setProperty(placement === 'left' ? 'right' : 'left', 'auto', 'important');
        root.querySelector('.kr-review-popup__heading').textContent = appearance.heading || 'Loved by our customers';
        const stars = root.querySelector('.kr-review-popup__stars');
        const icon = result.widgetAppearances?.branding?.ratingIcon === 'heart' ? ['♥', '♡'] : ['★', '☆'];
        stars.textContent = icon[0].repeat(review.rating) + icon[1].repeat(5 - review.rating);
        stars.setAttribute('aria-label', `${review.rating} out of 5 stars`);
        root.querySelector('.kr-review-popup__body').textContent = review.body;
        root.querySelector('.kr-review-popup__author').textContent = `— ${review.reviewerName || 'Anonymous'}`;
        root.querySelector('.kr-review-popup__close').addEventListener('click', () => { root.hidden = true; });
        window.setTimeout(() => { root.hidden = false; }, Math.max(0, Number(appearance.delaySeconds ?? 5)) * 1000);
      })
      .catch((error) => { console.error('Unable to load a review for the pop-up widget.', error); root.remove(); });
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
