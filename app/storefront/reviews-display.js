(() => {
  const init = (scope = document) => {
    const roots = scope.matches?.('.kr-reviews') ? [scope, ...scope.querySelectorAll('.kr-reviews')] : scope.querySelectorAll('.kr-reviews');
    roots.forEach((root) => {
if (!root || root.dataset.initialized === 'true') return;
    root.dataset.initialized = 'true';

    const summary = root.querySelector('.kr-reviews__summary');
    const ratingBreakdown = root.querySelector('.kr-reviews__rating-breakdown');
    const list = root.querySelector('.kr-reviews__list');
    const writeMessage = root.querySelector('.kr-reviews__write-message');
    const writeButton = root.querySelector('.kr-reviews__write');
    writeButton.addEventListener('click', () => {
      const form = root.querySelector('.kr-review-form') || [...document.querySelectorAll('.kr-review-form')].find((item) => item.dataset.productId === root.dataset.productId);
      if (!form) {
        writeMessage.textContent = 'The review form is unavailable. Please refresh the page and try again.';
        return;
      }
      const widgetSettings = window.KRReviewsApp?.widgetSettings || {};
      if (widgetSettings.accentColor) form.style.setProperty('--kr-accent-color', widgetSettings.accentColor);
      if (widgetSettings.starColor) form.style.setProperty('--kr-star-color', widgetSettings.starColor);
      if (widgetSettings.textColor) form.style.setProperty('--kr-text-color', widgetSettings.textColor);
      if (widgetSettings.cardColor) form.style.setProperty('--kr-card-color', widgetSettings.cardColor);
      if (widgetSettings.formHeading) form.querySelector('h2').textContent = widgetSettings.formHeading;
      if (widgetSettings.intro) form.querySelector('.kr-review-form__intro').textContent = widgetSettings.intro;
      if (widgetSettings.submitLabel) form.querySelector('.kr-review-form__submit').textContent = widgetSettings.submitLabel;
      form.showModal();
      form.querySelector('input[name="rating"]')?.focus({ preventScroll: true });
    });
    if (
      new URLSearchParams(window.location.search).get('kr_review') === '1' &&
      !window.KRReviewsApp?.reviewRequestOpenHandled
    ) {
      if (window.KRReviewsApp) window.KRReviewsApp.reviewRequestOpenHandled = true;
      window.setTimeout(() => writeButton.click(), 0);
    }
    if (!window.KRReviewsApp?.proxyUrl) {
      root.remove();
      return;
    }
    root.hidden = false;
    const productId = root.dataset.productId;

    if (!productId) {
      summary.textContent = root.dataset.noProduct;
      list.setAttribute('aria-busy', 'false');
      return;
    }

    const makeElement = (tagName, className, text) => {
      const element = document.createElement(tagName);
      if (className) element.className = className;
      if (text) element.textContent = text;
      return element;
    };

    const loadReviews = async () => {
      const storefrontRoot = window.Shopify?.routes?.root || '/';
      const proxyUrl = window.KRReviewsApp?.proxyUrl || `${storefrontRoot}apps/reviews`;
      const url = `${proxyUrl}?productId=${encodeURIComponent(productId)}`;
      const response = await fetch(url, { headers: { Accept: 'application/json' } });
      const contentType = response.headers.get('content-type') || '';
      const responseText = await response.text();

      if (!response.ok || !contentType.includes('application/json')) {
        throw new Error(`Review service returned HTTP ${response.status}.`);
      }

      return JSON.parse(responseText);
    };

    loadReviews()
      .then((result) => {
        const widgetSettings = result.widgetSettings || {};
        window.KRReviewsApp.widgetSettings = widgetSettings;
        root.style.setProperty('--kr-review-star-colour', widgetSettings.starColor || root.dataset.starColour || '#F5A623');
        root.style.setProperty('--kr-review-accent-colour', widgetSettings.accentColor || '#008060');
        root.style.setProperty('--kr-review-text-colour', widgetSettings.textColor || '#202223');
        root.style.setProperty('--kr-review-card-colour', widgetSettings.cardColor || '#FFFFFF');
        root.classList.add(`kr-reviews--${String(widgetSettings.layout || 'STANDARD').toLowerCase()}`);
        if (String(widgetSettings.layout).toUpperCase() === 'CARD') { const grid = result.widgetAppearances?.reviewGrid || {}; root.style.setProperty('--kr-review-grid-columns', String(grid.columns || 3)); root.style.setProperty('--kr-review-grid-rows', String(grid.rows || 2)); }
        const widgetHeading = root.querySelector('.kr-reviews__heading');
        widgetHeading.textContent = widgetSettings.heading || widgetHeading.textContent;
        root.querySelector('.kr-reviews__intro').textContent = widgetSettings.intro || '';
        const rating = Number(result.averageRating) || 0;
        const reviewCount = Number(result.reviewCount) || 0;
        const formattedRating = rating.toFixed(1);
        const stars = '★'.repeat(Math.round(rating)) + '☆'.repeat(5 - Math.round(rating));
        const summaryTemplate = reviewCount === 1
          ? root.dataset.summaryOne
          : root.dataset.summary;

        summary.replaceChildren();
        const starsElement = makeElement('span', 'kr-reviews__stars', stars);
        starsElement.setAttribute(
          'aria-label',
          root.dataset.ratingLabel.replace('__RATING__', formattedRating)
        );
        summary.append(starsElement, document.createTextNode(' '));
        summary.append(
          document.createTextNode(
            summaryTemplate
              .replace('__RATING__', formattedRating)
              .replace('__COUNT__', String(reviewCount))
          )
        );

        const ratingDistribution = result.ratingDistribution || {};
        ratingBreakdown.replaceChildren();
        ratingBreakdown.hidden = reviewCount === 0;
        [5, 4, 3, 2, 1].forEach((value) => {
          const count = Number(ratingDistribution[value]) || 0;
          const row = makeElement('div', 'kr-rating-row');
          const label = makeElement('span', 'kr-rating-row__label', `${value} ★`);
          const bar = makeElement('span', 'kr-rating-row__bar');
          bar.setAttribute('aria-hidden', 'true');
          const fill = makeElement('span', 'kr-rating-row__fill');
          fill.style.width = `${reviewCount ? (count / reviewCount) * 100 : 0}%`;
          bar.append(fill);
          const countText = makeElement('span', 'kr-rating-row__count', String(count));
          row.setAttribute('aria-label', `${value} stars: ${count} reviews`);
          row.append(label, bar, countText);
          ratingBreakdown.append(row);
        });

        if (reviewCount === 0) {
          list.append(makeElement('p', 'kr-reviews__empty', root.dataset.empty));
          return;
        }

        (result.reviews || []).forEach((review) => {
          const article = makeElement('article', 'kr-review');
          const reviewStars = makeElement(
            'div',
            'kr-reviews__stars kr-review__rating',
            '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating)
          );
          reviewStars.setAttribute('role', 'img');
          reviewStars.setAttribute(
            'aria-label',
            root.dataset.ratingLabel.replace('__RATING__', String(review.rating))
          );
          const profile = makeElement('div', 'kr-review__profile');
          const avatar = makeElement('span', 'kr-review__avatar', (review.reviewerName || '?').trim().charAt(0).toUpperCase());
          avatar.setAttribute('aria-hidden', 'true');
          const identity = makeElement('div', 'kr-review__identity');
          const reviewerName = makeElement('span', 'kr-review__name', review.reviewerName || 'Anonymous');
          const date = new Date(review.createdAt);
          const reviewDate = makeElement('span', 'kr-review__date', date.toLocaleDateString());
          identity.append(reviewerName, reviewDate);
          profile.append(avatar, identity);
          const title = makeElement('h3', 'kr-review__topic', review.topic || review.title || root.dataset.reviewTitle);

          const body = makeElement('p', 'kr-review__body', review.body);
          let mediaUrls = [];
          try { mediaUrls = JSON.parse(review.mediaUrls || '[]'); } catch { mediaUrls = []; }
          const media = makeElement('div', 'kr-review__media');
          mediaUrls.forEach((url) => {
            if (typeof url !== 'string') return;
            if (url.startsWith('data:image/')) {
              const image = makeElement('img');
              image.src = url;
              image.alt = 'Customer review photo';
              image.loading = 'lazy';
              media.append(image);
            } else if (url.startsWith('data:video/mp4') || url.startsWith('data:video/webm')) {
              const video = makeElement('video');
              video.src = url;
              video.controls = true;
              video.preload = 'metadata';
              video.setAttribute('aria-label', 'Customer review video');
              media.append(video);
            }
          });
          const meta = makeElement('div', 'kr-review__meta');
          if (review.verifiedPurchase) {
            meta.append(makeElement('span', 'kr-review__verified', root.dataset.verifiedPurchase));
          }

          article.append(reviewStars, profile, title, body);
          if (media.childElementCount) article.append(media);
          article.append(meta);
          list.append(article);
        });
        const layoutName = String(widgetSettings.layout || 'STANDARD').toUpperCase();
        if (layoutName !== 'CAROUSEL' && list.children.length > 0) {
          const configuredColumns = layoutName === 'CARD'
            ? Number(result.widgetAppearances?.reviewGrid?.columns) || 3
            : 1;
          let visibleRows = 2;
          const cards = [...list.children];
          const loadMore = makeElement('button', 'kr-reviews__load-more', 'Load more');
          loadMore.type = 'button';
          const showRows = () => {
            const columns = window.matchMedia('(max-width: 760px)').matches ? 1 : configuredColumns;
            const visibleCount = visibleRows * columns;
            cards.forEach((card, index) => {
              card.hidden = index >= visibleCount;
            });
            loadMore.hidden = visibleCount >= cards.length;
          };
          loadMore.addEventListener('click', () => {
            visibleRows += 1;
            showRows();
          });
          list.after(loadMore);
          showRows();
          window.addEventListener('resize', showRows);
        }
        if (String(widgetSettings.layout).toUpperCase() === 'CAROUSEL' && list.children.length > 1) {
          const controls = root.querySelector('.kr-reviews__carousel-controls');
          const navigation = result.widgetAppearances?.reviewCarousel?.navigation === 'dots' ? 'dots' : 'arrows';
          const cards = [...list.children];
          controls.replaceChildren();
          if (navigation === 'dots') {
            const dots = cards.map((card, index) => {
              const dot = makeElement('button'); dot.type = 'button'; dot.dataset.dot = 'true'; dot.setAttribute('aria-label', `Go to review ${index + 1}`); dot.setAttribute('aria-current', index === 0 ? 'true' : 'false');
              dot.addEventListener('click', () => { const left = card.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft; list.scrollTo({ left, behavior: 'smooth' }); }); controls.append(dot); return dot;
            });
            list.addEventListener('scroll', () => { const nearest = cards.reduce((best, card, index) => Math.abs(card.offsetLeft - list.scrollLeft) < Math.abs(cards[best].offsetLeft - list.scrollLeft) ? index : best, 0); dots.forEach((dot, index) => dot.setAttribute('aria-current', index === nearest ? 'true' : 'false')); }, { passive: true });
          } else {
            [[-1, 'Previous reviews', '←'], [1, 'Next reviews', '→']].forEach(([direction, label, glyph]) => { const button = makeElement('button', '', glyph); button.type = 'button'; button.setAttribute('aria-label', label); button.addEventListener('click', () => { const card = cards[0]; const gap = parseFloat(getComputedStyle(list).columnGap) || 0; list.scrollBy({ left: Number(direction) * (card.getBoundingClientRect().width + gap), behavior: 'smooth' }); }); controls.append(button); });
          }
          controls.hidden = false;
        }
      })
      .catch((error) => {
        console.error('Unable to load product reviews.', error);
        summary.textContent = root.dataset.error;
      })
      .finally(() => {
        list.setAttribute('aria-busy', 'false');
      });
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
