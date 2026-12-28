(() => {
  const appendQuestion = (container, item) => {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = item.question;
    const answer = document.createElement('p');
    answer.textContent = item.answer || '';
    details.append(summary, answer);
    container.append(details);
  };

  const init = (scope = document) => {
    const roots = scope.matches?.('.kr-faq') ? [scope, ...scope.querySelectorAll('.kr-faq')] : scope.querySelectorAll('.kr-faq');
    roots.forEach((root) => {
      if (!root || root.dataset.loaded === 'true') return;
      root.dataset.loaded = 'true';
      const productId = root.dataset.productId;
      const proxyUrl = window.KRReviewsApp?.proxyUrl;
      if (!productId || !proxyUrl) return;

      fetch(`${proxyUrl}?productId=${encodeURIComponent(productId)}`, { headers: { Accept: 'application/json' } })
        .then((response) => response.json())
        .then((data) => {
          const appearance = data.widgetAppearances?.faq || {};
          if (appearance.plan === 'PAID') return;
          root.style.setProperty('--kr-faq-text', appearance.textColor || '#202223');
          root.style.setProperty('--kr-faq-card', appearance.cardColor || '#fff');
          root.querySelector('.kr-faq__heading').textContent = appearance.heading || 'Frequently asked questions';
          const items = root.querySelector('.kr-faq__items');
          [1, 2, 3].forEach((index) => {
            const question = String(appearance[`question${index}`] || '').trim();
            const answer = String(appearance[`answer${index}`] || '').trim();
            if (question && answer) appendQuestion(items, { question, answer });
          });

          const displayRoot = document.createElement('div');
          fetch(`${proxyUrl}?resource=questions&productId=${encodeURIComponent(productId)}`, { headers: { Accept: 'application/json' } })
            .then((response) => response.json())
            .then((questionData) => {
              (questionData.questions || []).forEach((item) => appendQuestion(displayRoot, item));
              const answers = root.querySelector('.kr-faq__answers');
              if (displayRoot.childElementCount) answers.replaceChildren(...displayRoot.childNodes);
              const form = root.querySelector('.kr-faq__question-form');
              const message = root.querySelector('.kr-faq__question-message');
              form.addEventListener('submit', async (event) => {
                event.preventDefault();
                const formData = new FormData(form);
                const response = await fetch(proxyUrl, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                  body: JSON.stringify({
                    resource: 'question',
                    productId,
                    customerName: formData.get('customerName'),
                    customerEmail: formData.get('customerEmail'),
                    question: formData.get('question'),
                  }),
                });
                const result = await response.json().catch(() => ({}));
                message.textContent = response.ok ? result.message : (result.error || 'Unable to send your question. Please try again.');
                message.dataset.tone = response.ok ? 'success' : 'error';
                if (response.ok) form.reset();
              });
              if (items.childElementCount || root.querySelector('.kr-faq__questions')) root.hidden = false;
            })
            .catch((error) => console.error('Unable to load product questions.', error));
        })
        .catch((error) => console.error('Unable to load product FAQ.', error));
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
