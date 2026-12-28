(() => {
  const init = (scope = document) => {
    const roots = scope.matches?.('.kr-ai-summary') ? [scope, ...scope.querySelectorAll('.kr-ai-summary')] : scope.querySelectorAll('.kr-ai-summary');
    roots.forEach((root) => {
 if (!root || root.dataset.loaded === 'true') return;
 root.dataset.loaded = 'true';
 const productId = root.dataset.productId;
 if (!productId || !window.KRReviewsApp?.proxyUrl) return;
 fetch(`${window.KRReviewsApp.proxyUrl}?productId=${encodeURIComponent(productId)}`, {headers:{Accept:'application/json'}})
  .then((response) => response.json())
  .then((data) => {
   const appearance = data.widgetAppearances?.summary || {};
   const icon = data.widgetAppearances?.branding?.ratingIcon === 'heart' ? ['♥', '♡'] : ['★', '☆'];
   if (appearance.plan === 'PAID' || !data.reviewCount || !data.aiReviewSummary) return;
   root.style.setProperty('--kr-summary-text', appearance.textColor || '#202223');
   root.style.setProperty('--kr-summary-card', appearance.cardColor || '#fff');
   root.querySelector('.kr-ai-summary__heading').textContent = appearance.heading || 'What shoppers are saying';
   const average = Number(data.averageRating || 0).toFixed(1);
   const rating = root.querySelector('.kr-ai-summary__rating');
   rating.textContent = `${icon[0].repeat(Math.round(Number(average)))}${icon[1].repeat(5-Math.round(Number(average)))}  ${average} out of 5`;
   rating.style.color = appearance.starColor || '#F5A623';
   root.querySelector('.kr-ai-summary__text').textContent = data.aiReviewSummary;
   root.querySelector('.kr-ai-summary__source').textContent = `Based on ${data.reviewCount} approved ${data.reviewCount === 1 ? 'review' : 'reviews'}`;
   root.hidden = false;
  }).catch((error) => console.error('Unable to load AI review summary.', error));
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
