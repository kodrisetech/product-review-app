(() => {
  const init = (scope = document) => {
    const roots = scope.matches?.('.kr-faq') ? [scope, ...scope.querySelectorAll('.kr-faq')] : scope.querySelectorAll('.kr-faq');
    roots.forEach((root) => {
 if (!root || root.dataset.loaded === 'true') return;
 root.dataset.loaded = 'true';
 const productId = root.dataset.productId;
 if (!productId || !window.KRReviewsApp?.proxyUrl) return;
 fetch(`${window.KRReviewsApp.proxyUrl}?productId=${encodeURIComponent(productId)}`, {headers:{Accept:'application/json'}})
  .then((response) => response.json())
  .then((data) => {
   const appearance = data.widgetAppearances?.faq || {};
   if (appearance.plan === 'PAID') return;
   root.style.setProperty('--kr-faq-text', appearance.textColor || '#202223');
   root.style.setProperty('--kr-faq-card', appearance.cardColor || '#fff');
   root.querySelector('.kr-faq__heading').textContent = appearance.heading || 'Frequently asked questions';
   const items = root.querySelector('.kr-faq__items');
   [1,2,3].forEach((index) => {
    const question = String(appearance[`question${index}`] || '').trim();
    const answer = String(appearance[`answer${index}`] || '').trim();
    if (!question || !answer) return;
    const details = document.createElement('details');
    const summary = document.createElement('summary'); summary.textContent = question;
    const paragraph = document.createElement('p'); paragraph.textContent = answer;
    details.append(summary, paragraph); items.append(details);
   });
   if (items.childElementCount) root.hidden = false;
  }).catch((error) => console.error('Unable to load product FAQ.', error));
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
