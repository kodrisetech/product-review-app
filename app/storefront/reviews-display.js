(() => {
  let closeCurrentVideo = () => {};
  const openReviewMedia = (url, isVideo) => {
    closeCurrentVideo();
    const overlay = document.createElement('div');
    overlay.className = 'kr-review-lightbox';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', isVideo ? 'Review video' : 'Review photo');
    const dialog = document.createElement('div');
    dialog.className = 'kr-review-lightbox__dialog';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'kr-review-lightbox__close';
    close.setAttribute('aria-label', 'Close media');
    close.textContent = '×';
    const player = document.createElement(isVideo ? 'video' : 'img');
    player.src = url;
    if (isVideo) {
      player.controls = true;
      player.autoplay = true;
      player.playsInline = true;
    } else player.alt = 'Customer review photo';
    const onKeyDown = (event) => {
      if (event.key === 'Escape') closeLightbox();
    };
    const closeLightbox = () => {
      player.pause?.();
      document.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      if (closeCurrentVideo === closeLightbox) closeCurrentVideo = () => {};
    };
    closeCurrentVideo = closeLightbox;
    close.addEventListener('click', closeLightbox);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeLightbox();
    });
    document.addEventListener('keydown', onKeyDown);
    dialog.append(close, player);
    overlay.append(dialog);
    document.body.append(overlay);
    player.play?.().catch(() => {});
  };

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
        writeMessage.textContent = 'Refresh and try again.';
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
        const brand = result.widgetAppearances?.branding || {};
        const filledIcon = brand.ratingIcon === 'heart' ? '♥' : '★';
        const emptyIcon = brand.ratingIcon === 'heart' ? '♡' : '☆';
        const formatDate = (date) => {
          const parts = { month: String(date.getMonth() + 1).padStart(2, '0'), day: String(date.getDate()).padStart(2, '0'), year: String(date.getFullYear()) };
          return brand.dateFormat === 'DD/MM/YYYY' ? `${parts.day}/${parts.month}/${parts.year}` : brand.dateFormat === 'YYYY-MM-DD' ? `${parts.year}-${parts.month}-${parts.day}` : `${parts.month}/${parts.day}/${parts.year}`;
        };
        window.KRReviewsApp.widgetSettings = widgetSettings;
        root.style.setProperty('--kr-review-star-colour', widgetSettings.starColor || root.dataset.starColour || '#F5A623');
        root.style.setProperty('--kr-review-accent-colour', widgetSettings.accentColor || '#008060');
        root.style.setProperty('--kr-review-text-colour', widgetSettings.textColor || '#202223');
        root.style.setProperty('--kr-review-card-colour', widgetSettings.cardColor || '#FFFFFF');
        root.classList.add(`kr-reviews--${String(widgetSettings.layout || 'STANDARD').toLowerCase()}`);
        const widgetHeading = root.querySelector('.kr-reviews__heading');
        widgetHeading.textContent = widgetSettings.heading || widgetHeading.textContent;
        root.querySelector('.kr-reviews__intro').textContent = widgetSettings.intro || '';
        const rating = Number(result.averageRating) || 0;
        const reviewCount = Number(result.reviewCount) || 0;
        const formattedRating = rating.toFixed(1);
        const stars = filledIcon.repeat(Math.round(rating)) + emptyIcon.repeat(5 - Math.round(rating));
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
          const label = makeElement('span', 'kr-rating-row__label', `${value} ${filledIcon}`);
          const bar = makeElement('span', 'kr-rating-row__bar');
          bar.setAttribute('aria-hidden', 'true');
          const fill = makeElement('span', 'kr-rating-row__fill');
          fill.style.width = `${reviewCount ? (count / reviewCount) * 100 : 0}%`;
          bar.append(fill);
          const countText = makeElement('span', 'kr-rating-row__count', String(count));
          row.dataset.star = String(value);
          row.dataset.count = String(count);
          row.setAttribute('aria-label', `${value} stars: ${count} reviews`);
          row.append(label, bar, countText);
          ratingBreakdown.append(row);
        });

        if (reviewCount === 0) {
          list.append(makeElement('p', 'kr-reviews__empty', root.dataset.empty));
          return;
        }

        const layoutName = String(widgetSettings.layout || 'STANDARD').toUpperCase();
        const board = layoutName === 'STANDARD';
        const grid = layoutName === 'CARD';
        const galleryItems = [];
        const addMedia = (parent, url, isVideo) => {
          const button = makeElement('button', isVideo ? 'kr-review__video' : 'kr-review__photo');
          button.setAttribute('aria-label', isVideo ? 'Play review video' : 'View review photo');
          button.type = 'button';
          if (isVideo) {
            const video = makeElement('video');
            video.src = url;
            video.muted = true;
            video.playsInline = true;
            button.append(video, makeElement('span', 'kr-review__video-play'));
          } else {
            const image = makeElement('img');
            image.src = url;
            image.alt = '';
            button.append(image);
          }
          button.addEventListener('click', () => openReviewMedia(url, isVideo));
          parent.append(button);
        };
        if (board) root.classList.add('kr-reviews--board');
        (result.reviews || []).forEach((review) => {
          const article = makeElement('article', 'kr-review');
          const reviewStars = makeElement(
            'div',
            'kr-reviews__stars kr-review__rating',
            filledIcon.repeat(review.rating) + emptyIcon.repeat(5 - review.rating)
          );
          reviewStars.setAttribute('role', 'img');
          reviewStars.setAttribute(
            'aria-label',
            root.dataset.ratingLabel.replace('__RATING__', String(review.rating))
          );
          const profile = makeElement('div', 'kr-review__profile');
          const initial = (review.reviewerName || '?').trim().charAt(0).toUpperCase();
          const avatar = makeElement('span', 'kr-review__avatar', initial);
          avatar.setAttribute('aria-hidden', 'true');
          const identity = makeElement('div', 'kr-review__identity');
          const reviewerName = makeElement('span', 'kr-review__name', review.reviewerName || 'Anonymous');
          const date = new Date(review.createdAt);
          const reviewDate = makeElement('span', 'kr-review__date', formatDate(date));
          identity.append(reviewerName, reviewDate);
          profile.append(avatar, identity);
          const title = makeElement('h3', 'kr-review__topic', review.topic || review.title || root.dataset.reviewTitle);
          const body = makeElement('p', 'kr-review__body', review.body);
          let mediaUrls = [];
          try { mediaUrls = JSON.parse(review.mediaUrls || '[]'); } catch { mediaUrls = []; }
          const media = makeElement('div', 'kr-review__media');
          if (!Array.isArray(mediaUrls)) mediaUrls = [];
          mediaUrls.forEach((url) => {
            if (typeof url !== 'string') return;
            const isVideo = url.startsWith('data:video/mp4') || url.startsWith('data:video/webm');
            if (!url.startsWith('data:image/') && !isVideo) return;
            galleryItems.push({ url, isVideo });
            addMedia(media, url, isVideo);
          });
          article.dataset.rating = String(review.rating);
          article.dataset.media = media.childElementCount ? '1' : '0';
          const meta = makeElement('div', 'kr-review__meta');
          if (review.verifiedPurchase) meta.append(makeElement('span', 'kr-review__verified', root.dataset.verifiedPurchase));
          const head = makeElement('div', 'kr-review__head');
          head.append(profile, reviewStars);
          article.append(head);
          if (!board && !grid) article.append(title);
          if (grid) {
            const content = makeElement('div', 'kr-review__content');
            content.append(title, body);
            article.append(content);
            const characters = Array.from(review.body || '');
            const limit = 160;
            if (characters.length > limit) {
              const excerpt = characters.slice(0, limit).join('').trimEnd() + '…';
              body.textContent = excerpt;
              const toggle = makeElement('button', 'kr-review__more', 'Read More');
              toggle.type = 'button';
              toggle.setAttribute('aria-expanded', 'false');
              toggle.addEventListener('click', () => {
                const expand = toggle.getAttribute('aria-expanded') === 'false';
                toggle.setAttribute('aria-expanded', String(expand));
                toggle.textContent = expand ? 'Read Less' : 'Read More';
                body.textContent = expand ? review.body : excerpt;
                content.scrollTop = 0;
              });
              article.append(toggle);
            }
            if (!media.childElementCount) media.append(makeElement('span', 'kr-review__placeholder', 'No Media Uploaded'));
            article.append(media);
          } else {
            article.append(body);
            if (media.childElementCount) article.append(media);
          }
          if (meta.childElementCount) article.append(meta);
          const replyText = typeof review.reply === 'string' ? review.reply.trim() : '';
          if (replyText) {
            const reply = makeElement('div', 'kr-review__reply');
            reply.append(
              makeElement('span', 'kr-review__reply-label', 'Store reply'),
              makeElement('p', 'kr-review__reply-body', replyText),
            );
            (article.querySelector('.kr-review__content') || article).append(reply);
          }
          list.append(article);
        });
        if (board) {
          summary.hidden = true;
          const total = root.querySelector('.kr-reviews__total');
          total.hidden = false;
          total.textContent = `${reviewCount} total`;
          const filters = root.querySelector('.kr-reviews__filters');
          filters.hidden = false;
          const [allButton, mediaButton, starPill] = filters.querySelectorAll('button');
          mediaButton.textContent = `With media (${galleryItems.length})`;
          const bento = root.querySelector('.kr-reviews__bento');
          bento.hidden = false;
          if (!galleryItems.length) bento.classList.add('is-no-media');
          bento.querySelector('strong').textContent = formattedRating;
          bento.querySelector('.kr-reviews__based').textContent = `Based on ${reviewCount} verified reviews`;
          bento.querySelector('.kr-reviews__score-stars').style.setProperty('--p', `${(rating / 5) * 100}%`);
          const mediaCol = bento.querySelector('.kr-reviews__customer-media');
          bento.insertBefore(ratingBreakdown, mediaCol);
          mediaCol.querySelector('span:last-child').textContent = `${galleryItems.length} items`;
          galleryItems.slice(0, 2).forEach((item) => addMedia(bento.querySelector('.kr-reviews__gallery'), item.url, item.isVideo));
          const proof = root.querySelector('.kr-reviews__proof');
          proof.hidden = false;
          const faces = proof.querySelector('.kr-reviews__faces');
          const reviews = result.reviews || [];
          reviews.slice(0, 3).forEach((review) => faces.append(makeElement('span', 'kr-reviews__face', (review.reviewerName || '?').trim().charAt(0).toUpperCase())));
          if (reviews.length > 3) faces.append(makeElement('span', 'kr-reviews__face is-more', `+${reviews.length - 3}`));
          proof.querySelector('.kr-reviews__proof-text').textContent = `${reviewCount} people shared their experience with ${root.dataset.shopName || 'us'}`;
          writeButton.textContent = '★  Write your review';
          proof.append(writeButton);
          let starFilter = 0;
          let mediaOnly = false;
          const cards = [...list.children];
          const apply = () => {
            cards.forEach((card) => { card.hidden = Boolean((starFilter && Number(card.dataset.rating) !== starFilter) || (mediaOnly && card.dataset.media !== '1')); });
            allButton.classList.toggle('is-active', !mediaOnly);
            mediaButton.classList.toggle('is-active', mediaOnly);
            starPill.hidden = !starFilter;
            starPill.textContent = starFilter ? `${starFilter} stars ×` : '';
            [...ratingBreakdown.children].forEach((row) => row.classList.toggle('is-on', Number(row.dataset.star) === starFilter));
          };
          allButton.addEventListener('click', () => { mediaOnly = false; starFilter = 0; apply(); });
          mediaButton.addEventListener('click', () => { mediaOnly = true; starFilter = 0; apply(); });
          starPill.addEventListener('click', () => { starFilter = 0; apply(); });
          [...ratingBreakdown.children].forEach((row) => {
            if (!Number(row.dataset.count)) return;
            row.classList.add('is-button');
            row.addEventListener('click', () => { const value = Number(row.dataset.star); starFilter = starFilter === value ? 0 : value; apply(); });
          });
        }
        if (grid) {
          const settings = result.widgetAppearances?.reviewGrid;
          const rows = Math.min(4, Math.max(1, parseInt(settings?.rows, 10) || 2));
          const columns = Math.min(4, Math.max(1, parseInt(settings?.columns, 10) || 3));
          const cards = [...list.children];
          const controls = root.querySelector('.kr-reviews__carousel-controls');
          const previous = makeElement('button', '', 'Previous');
          const next = makeElement('button', '', 'Next');
          previous.type = next.type = 'button';
          const status = makeElement('span');
          status.setAttribute('aria-live', 'polite');
          controls.setAttribute('aria-label', 'Review pages');
          controls.replaceChildren(previous, status, next);
          let start = 0;
          let size = 0;
          const showPage = (index) => {
            start = Math.floor(index / size) * size;
            cards.forEach((card, i) => { card.hidden = i < start || i >= start + size; });
            previous.disabled = start === 0;
            next.disabled = start + size >= cards.length;
            status.textContent = (1 + start / size) + ' / ' + Math.ceil(cards.length / size);
            controls.hidden = cards.length <= size;
          };
          previous.onclick = () => showPage(start - size);
          next.onclick = () => showPage(start + size);
          const resize = () => {
            const count = Math.min(columns, Math.max(1, Math.floor((list.clientWidth + 16) / 256)));
            if (size === rows * count) return;
            list.style.setProperty('--kr-review-grid-columns', count);
            size = rows * count;
            showPage(start);
          };
          resize();
          new ResizeObserver(resize).observe(list);
        }
        if (layoutName === 'CAROUSEL' && list.children.length > 1) {
          const controls = root.querySelector('.kr-reviews__carousel-controls');
          const navigation = result.widgetAppearances?.reviewCarousel?.navigation === 'dots' ? 'dots' : 'arrows';
          const cards = [...list.children];
          controls.replaceChildren();
          if (navigation === 'dots') {
            const dots = cards.map((card, index) => {
              const dot = makeElement('button'); dot.type = 'button'; dot.dataset.dot = 'true'; dot.setAttribute('aria-label', `Go to review ${index + 1}`); dot.setAttribute('aria-current', index === 0 ? 'true' : 'false');
              dot.addEventListener('click', () => { list.scrollTo({ left: card.offsetLeft - cards[0].offsetLeft, behavior: 'smooth' }); }); controls.append(dot); return dot;
            });
            list.addEventListener('scroll', () => {
              const active = Math.round(list.scrollLeft / (cards[1].offsetLeft - cards[0].offsetLeft));
              dots.forEach((dot, i) => dot.setAttribute('aria-current', String(i === active)));
            });
          } else {
            [[-1, 'Previous', '←'], [1, 'Next', '→']].forEach(([direction, label, glyph]) => { const button = makeElement('button', '', glyph); button.type = 'button'; button.setAttribute('aria-label', label); button.addEventListener('click', () => { const card = cards[0]; list.scrollBy({ left: Number(direction) * card.offsetWidth, behavior: 'smooth' }); }); controls.append(button); });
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
