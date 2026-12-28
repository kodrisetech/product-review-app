(() => {
  const init = (scope = document) => {
    const roots = scope.matches?.('.kr-review-carousel') ? [scope, ...scope.querySelectorAll('.kr-review-carousel')] : scope.querySelectorAll('.kr-review-carousel');
    roots.forEach((root) => {
    if (!root || root.dataset.initialized === 'true') return;
    root.dataset.initialized = 'true';
    if (!window.KRReviewsApp?.proxyUrl) { root.remove(); return; }
    const productId = root.dataset.productId;
    if (!productId) { root.remove(); return; }
    const proxyUrl = window.KRReviewsApp.proxyUrl || `${window.Shopify?.routes?.root || '/'}apps/reviews`;
    fetch(`${proxyUrl}?productId=${encodeURIComponent(productId)}`, { headers:{ Accept:'application/json' } })
      .then((response) => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.json(); })
      .then((result) => {
        const brand = result.widgetAppearances?.branding || {};
        const icon = brand.ratingIcon === 'heart' ? ['♥', '♡'] : ['★', '☆'];
        const formatDate = (date) => {
          const month = String(date.getMonth() + 1).padStart(2, '0');
          const day = String(date.getDate()).padStart(2, '0');
          const year = String(date.getFullYear());
          return brand.dateFormat === 'DD/MM/YYYY' ? `${day}/${month}/${year}` : brand.dateFormat === 'YYYY-MM-DD' ? `${year}-${month}-${day}` : `${month}/${day}/${year}`;
        };
        const reviews = result.reviews || [];
        if (!reviews.length) { root.remove(); return; }
        const settings = result.widgetSettings || {};
        const appearanceKey = ({ cards:'cards', testimonials:'testimonials', videos:'videos', grid:'grid', snippets:'snippets' })[root.dataset.variant] || 'cards';
        const appearance = result.widgetAppearances?.[appearanceKey] || {};
        const navigation = appearance.navigation === 'dots' ? 'dots' : 'arrows';
        root.style.setProperty('--kr-review-star-colour', appearance.starColor || settings.starColor || root.dataset.starColour);
        root.style.setProperty('--kr-review-text-colour', appearance.textColor || settings.textColor || '#202223');
        root.style.setProperty('--kr-review-card-colour', appearance.cardColor || settings.cardColor || '#fff');
        const columns = [2,3,4].includes(Number(appearance.columns)) ? Number(appearance.columns) : 3;
        const sizeCards = () => {
          const width = root.clientWidth;
          if (!width) return;
          const mobile = width <= 760;
          const card = mobile ? Math.round(width * 0.86) : Math.max(180, Math.floor((width - 16 * (columns - 1)) / columns));
          root.style.setProperty('--kr-review-card-width', `${card}px`);
        };
        window.addEventListener('resize', sizeCards);
        root.style.setProperty('--kr-review-accent-colour', appearance.accentColor || '#008060');
        root.style.setProperty('--kr-review-grid-columns', String(appearance.columns || 3));
        root.style.setProperty('--kr-review-grid-rows', String(appearance.rows || 4));
        root.querySelector('.kr-review-carousel__heading').textContent = appearance.heading || root.dataset.heading;
        const selectedReviews = root.dataset.variant === 'videos'
          ? reviews.filter((review) => { try { return JSON.parse(review.mediaUrls || '[]').some((url) => typeof url === 'string' && url.startsWith('data:video/')); } catch { return false; } })
          : root.dataset.variant === 'grid' ? reviews.slice(0, (appearance.columns || 3) * (appearance.rows || 4)) : reviews;
        if (!selectedReviews.length) { root.remove(); return; }
        let index = 0;
        const createReview = (review, className = 'kr-review-carousel__item') => {
          const article = document.createElement(root.dataset.variant === 'testimonials' ? 'div' : 'article');
          article.className = className;
          const stars = document.createElement('div'); stars.className = 'kr-review-carousel__stars';
          stars.textContent = icon[0].repeat(review.rating) + icon[1].repeat(5 - review.rating);
          stars.setAttribute('role','img'); stars.setAttribute('aria-label',`${review.rating} out of 5 stars`);
          const profile = document.createElement('div'); profile.className = 'kr-review-carousel__profile';
          const name = document.createElement('strong'); name.textContent = review.reviewerName || 'Anonymous';
          const date = document.createElement('span'); date.className = 'kr-review-carousel__date'; date.textContent = formatDate(new Date(review.createdAt));
          profile.append(name,date);
          const title = document.createElement('h3'); title.textContent = review.topic || review.title || 'Customer review';
          const body = document.createElement('p'); body.textContent = review.body;
          if (root.dataset.variant === 'videos') {
            let urls = [];
            try { urls = JSON.parse(review.mediaUrls || '[]'); } catch { urls = []; }
            const videoUrl = urls.find((url) => typeof url === 'string' && (url.startsWith('data:video/mp4') || url.startsWith('data:video/webm')));
            if (videoUrl) { const video = document.createElement('video'); video.src = videoUrl; video.controls = true; video.preload = 'metadata'; video.setAttribute('aria-label', `Review video from ${review.reviewerName || 'a customer'}`); article.append(video); }
          }
          article.append(stars,profile,title,body);
          return article;
        };
        if (root.dataset.variant === 'snippets') {
          const review = selectedReviews[0];
          const snippet = root.querySelector('.kr-review-carousel__snippet');
          const stars = document.createElement('div'); stars.className = 'kr-review-carousel__stars'; stars.textContent = icon[0].repeat(review.rating) + icon[1].repeat(5 - review.rating);
          const heading = document.createElement('strong'); heading.textContent = review.topic || review.title || root.dataset.heading;
          const quote = document.createElement('blockquote'); quote.textContent = review.body;
          const author = document.createElement('span'); author.textContent = `— ${review.reviewerName || 'Anonymous'}`;
          const reviewWidget = [...document.querySelectorAll('.kr-reviews')].find((widget) => widget.dataset.productId === root.dataset.productId);
          snippet.append(stars,heading,quote,author);
          if (reviewWidget?.id) { const link = document.createElement('a'); link.href = `#${reviewWidget.id}`; link.textContent = 'Read all reviews'; snippet.append(link); }
        } else if (root.dataset.variant !== 'testimonials') {
          const track = root.querySelector('.kr-review-carousel__track');
          selectedReviews.forEach((review) => track.append(createReview(review)));
          if (['cards','videos'].includes(root.dataset.variant) && track.children.length > 1) {
            const nav = root.querySelector('.kr-review-carousel__navigation');
            const cards = [...track.children]; nav.replaceChildren();
            if (navigation === 'dots') {
              const dots = cards.map((card, i) => { const dot = document.createElement('button'); dot.type = 'button'; dot.setAttribute('aria-label', `Go to review ${i + 1}`); dot.setAttribute('aria-current', i === 0 ? 'true' : 'false'); dot.addEventListener('click', () => { const left = card.getBoundingClientRect().left - track.getBoundingClientRect().left + track.scrollLeft; track.scrollTo({ left, behavior:'smooth' }); }); nav.append(dot); return dot; });
              track.addEventListener('scroll', () => { const nearest = cards.reduce((best, card, i) => Math.abs(card.offsetLeft-track.scrollLeft) < Math.abs(cards[best].offsetLeft-track.scrollLeft) ? i : best, 0); dots.forEach((dot,i) => dot.setAttribute('aria-current', i === nearest ? 'true' : 'false')); }, { passive:true });
            } else {
              [[-1,'Previous reviews','←'],[1,'Next reviews','→']].forEach(([direction,label,glyph]) => { const button = document.createElement('button'); button.type='button'; button.textContent=glyph; button.setAttribute('aria-label',label); button.style.cssText='width:40px;height:40px;border:1px solid var(--kr-review-accent-colour,#008060);border-radius:50%;background:transparent;color:var(--kr-review-accent-colour,#008060);font:inherit;cursor:pointer'; button.addEventListener('click', () => { const gap = parseFloat(getComputedStyle(track).columnGap)||0; track.scrollBy({ left:Number(direction)*(cards[0].getBoundingClientRect().width+gap), behavior:'smooth' }); }); nav.append(button); });
            }
            nav.hidden = false;
          }
        } else {
          const quote = root.querySelector('.kr-review-carousel__quote');
          const controls = root.querySelector('.kr-review-carousel__controls');
          const render = () => { quote.replaceChildren(createReview(selectedReviews[index], 'kr-review-carousel__testimonial')); controls.replaceChildren();
            if (navigation === 'dots') selectedReviews.forEach((_, i) => { const dot = document.createElement('button'); dot.type='button'; dot.dataset.dot='true'; dot.setAttribute('aria-label',`Show testimonial ${i+1}`); dot.setAttribute('aria-current',i===index?'true':'false'); dot.addEventListener('click',()=>{index=i;render()}); controls.append(dot); });
            else { const previous=document.createElement('button'); previous.type='button'; previous.textContent='←'; previous.setAttribute('aria-label','Previous testimonial'); const counter=document.createElement('span'); counter.textContent=`${index+1} / ${selectedReviews.length}`; const next=document.createElement('button'); next.type='button'; next.textContent='→'; next.setAttribute('aria-label','Next testimonial'); previous.addEventListener('click',()=>{index=(index-1+selectedReviews.length)%selectedReviews.length;render()}); next.addEventListener('click',()=>{index=(index+1)%selectedReviews.length;render()}); controls.append(previous,counter,next); }
          };
          render();
        }
        root.hidden = false;
        requestAnimationFrame(sizeCards);
      })
      .catch((error) => { console.error('Unable to load carousel reviews.', error); root.remove(); });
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
