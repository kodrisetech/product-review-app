(() => {
  const init = (scope = document) => {
    const roots = scope.matches?.(".kr-review-form")
      ? [scope, ...scope.querySelectorAll(".kr-review-form")]
      : scope.querySelectorAll(".kr-review-form");
    roots.forEach((root) => {
      if (!root || root.dataset.initialized === "true") return;
      root.dataset.initialized = "true";

      const form = root.querySelector("form");
      const message = root.querySelector(".kr-review-form__message");
      const submitButton = form.querySelector('button[type="submit"]');
      const ratingHelp = root.querySelector(".kr-review-form__rating-help");
      const steps = [...form.querySelectorAll(".kr-review-form__step")];
      const stepLabel = form.querySelector(".kr-review-form__step-label");
      const nextButton = form.querySelector(".kr-review-form__next");
      const backButton = form.querySelector(".kr-review-form__back");
      const mediaInput = form.querySelector('input[name="media"]');
      if (!window.KRReviewsApp?.proxyUrl) {
        root.remove();
        return;
      }
      root
        .querySelector(".kr-review-form__close")
        .addEventListener("click", () => root.close());
      root.addEventListener("click", (event) => {
        if (event.target === root) root.close();
      });
      let currentStep = 0;
      const productId = root.dataset.productId;
      const reviewType = root.dataset.reviewType || "PRODUCT";
      const mediaReminderToken = new URLSearchParams(window.location.search).get("kr_review_media");
      const mediaOnly = Boolean(mediaReminderToken) && reviewType !== "STORE";

      if (!productId && reviewType !== "STORE") {
        submitButton.disabled = true;
        message.textContent = root.dataset.selectProduct;
        return;
      }

      const showStep = (index) => {
        currentStep = index;
        steps.forEach((step, stepIndex) => {
          step.hidden = stepIndex !== index;
        });
        stepLabel.textContent = `Step ${index + 1} of 4 · ${["Your rating", "About you", "Add photos", "Your review"][index]}`;
        backButton.hidden = index === 0;
        nextButton.hidden = index === steps.length - 1;
        submitButton.hidden = index !== steps.length - 1;
      };
      nextButton.addEventListener("click", () => {
        for (const field of steps[currentStep].querySelectorAll(
          "input, textarea",
        )) {
          if (field.type !== "file" && !field.reportValidity()) return;
        }
        if (
          currentStep === 1 &&
          !form.elements.reviewerName.value.trim() &&
          !form.elements.anonymous.checked
        ) {
          form.elements.reviewerName.setCustomValidity(
            "Enter your name or choose anonymous.",
          );
          form.elements.reviewerName.reportValidity();
          return;
        }
        showStep(Math.min(currentStep + 1, steps.length - 1));
      });
      backButton.addEventListener("click", () =>
        showStep(Math.max(0, currentStep - 1)),
      );
      form.elements.reviewerName.addEventListener("input", () =>
        form.elements.reviewerName.setCustomValidity(""),
      );
      form.elements.anonymous.addEventListener("change", () => {
        form.elements.reviewerName.required = !form.elements.anonymous.checked;
        form.elements.reviewerName.disabled = form.elements.anonymous.checked;
      });
      mediaInput.addEventListener("change", () => {
        const files = [...mediaInput.files];
        const videoFiles = files.filter(
          (file) => file.type === "video/mp4" || file.type === "video/webm",
        );
        const invalidFiles = files.some((file) => {
          const isImage = ["image/jpeg", "image/png", "image/webp"].includes(
            file.type,
          );
          const isVideo = ["video/mp4", "video/webm"].includes(file.type);
          return (
            (!isImage && !isVideo) ||
            (isImage && file.size > 500000) ||
            (isVideo && file.size > 1000000)
          );
        });
        if (files.length > 3 || videoFiles.length > 1 || invalidFiles) {
          mediaInput.setCustomValidity(
            "Choose up to 3 supported files, with no more than one MP4/WebM video up to 1 MB and images up to 500 KB each.",
          );
          mediaInput.reportValidity();
          mediaInput.value = "";
          return;
        }
        mediaInput.setCustomValidity("");
        const previews = form.querySelector(".kr-review-form__previews");
        previews.replaceChildren(
          ...files.map((file) => {
            const preview = file.type.startsWith("video/")
              ? document.createElement("video")
              : document.createElement("img");
            preview.setAttribute("aria-label", `Preview: ${file.name}`);
            if (preview instanceof HTMLVideoElement) preview.controls = true;
            preview.src = URL.createObjectURL(file);
            return preview;
          }),
        );
      });
      if (mediaOnly) {
        steps.forEach((step, index) => { step.hidden = index !== 2; });
        stepLabel.textContent = "Add a photo or video to your review";
        backButton.hidden = true;
        nextButton.hidden = true;
        submitButton.hidden = false;
        root.showModal();
      } else {
        showStep(0);
      }

      const starLabels = root.querySelectorAll(".kr-review-form__star");
      let ratingIcons = window.KRReviewsApp?.widgetAppearances?.branding?.ratingIcon === "heart" ? ["♥", "♡"] : ["★", "☆"];
      const applyRatingIcon = (iconName) => {
        ratingIcons = iconName === "heart" ? ["♥", "♡"] : ["★", "☆"];
        const selected = Number(form.querySelector('input[name="rating"]:checked')?.value || 0);
        starLabels.forEach((label) => {
          const labelRating = Number(label.htmlFor.split("-").pop());
          label.textContent = labelRating <= selected ? ratingIcons[0] : ratingIcons[1];
        });
      };
      starLabels.forEach((label) => { label.textContent = ratingIcons[1]; });
      const loadBranding = () => {
        if (!window.KRReviewsApp?.proxyUrl) return;
        fetch(`${window.KRReviewsApp.proxyUrl}?appearance=all`, { headers: { Accept: "application/json" } })
          .then((response) => response.ok ? response.json() : null)
          .then((data) => applyRatingIcon(data?.widgetAppearances?.branding?.ratingIcon))
          .catch(() => {});
      };
      loadBranding();
      window.addEventListener("kr-reviews:ready", loadBranding, { once: true });
      const setHighlightedStars = (rating) => {
        starLabels.forEach((label) => {
          const labelRating = Number(label.htmlFor.split("-").pop());
          label.classList.toggle("is-active", labelRating <= rating);
          label.textContent = labelRating <= rating ? ratingIcons[0] : ratingIcons[1];
        });
      };

      form.querySelectorAll('input[name="rating"]').forEach((input) => {
        input.addEventListener("change", () => {
          setHighlightedStars(Number(input.value));
          ratingHelp.textContent = root.dataset.ratingSelected.replace(
            "RATING",
            input.value,
          );
        });
      });

      root
        .querySelector(".kr-review-form__stars")
        .addEventListener("pointerleave", () => {
          const selectedRating = Number(
            form.querySelector('input[name="rating"]:checked')?.value || 0,
          );
          setHighlightedStars(selectedRating);
        });
      starLabels.forEach((label) => {
        label.addEventListener("pointerenter", () => {
          setHighlightedStars(Number(label.htmlFor.split("-").pop()));
        });
      });

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const ratingInput = form.querySelector('input[name="rating"]');
        if (!mediaOnly && !form.querySelector('input[name="rating"]:checked')) {
          showStep(0);
          message.textContent = "Choose a star rating to continue.";
          ratingInput?.focus();
          return;
        }
        for (let index = 1; !mediaOnly && index < steps.length; index++) {
          const invalidField = [
            ...steps[index].querySelectorAll("input, textarea"),
          ].find((field) => field.type !== "file" && !field.checkValidity());
          if (invalidField) {
            showStep(index);
            if (
              index === 1 &&
              form.elements.anonymous.checked &&
              invalidField.name === "reviewerName"
            )
              continue;
            message.textContent =
              "Please check the highlighted field before submitting.";
            invalidField.focus();
            invalidField.reportValidity();
            return;
          }
        }
        if (!mediaOnly &&
          !form.elements.anonymous.checked &&
          !form.elements.reviewerName.value.trim()
        ) {
          showStep(1);
          message.textContent = "Enter your name or choose anonymous.";
          form.elements.reviewerName.focus();
          return;
        }
        if (mediaOnly && !mediaInput.files.length) {
          message.textContent = "Choose at least one photo or video to add.";
          mediaInput.focus();
          return;
        }
        submitButton.disabled = true;
        message.textContent = root.dataset.submitting;
        try {
          const mediaUrls = await Promise.all(
            [...mediaInput.files].map(
              (file) =>
                new Promise((resolve, reject) => {
                  const reader = new FileReader();
                  reader.onload = () => resolve(reader.result);
                  reader.onerror = () =>
                    reject(
                      new Error(
                        "A selected image could not be read. Please remove it or choose another image.",
                      ),
                    );
                  reader.readAsDataURL(file);
                }),
            ),
          );
          const storefrontRoot = window.Shopify?.routes?.root || "/";
          const proxyUrl =
            window.KRReviewsApp?.proxyUrl || `${storefrontRoot}apps/reviews`;
          const response = await fetch(proxyUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(mediaOnly
              ? { intent: "append-review-media", token: mediaReminderToken, mediaUrls }
              : {
                  ...Object.fromEntries(new FormData(form).entries()),
                  reviewerName: form.elements.anonymous.checked ? "Anonymous" : form.elements.reviewerName.value.trim(),
                  mediaUrls,
                  reviewType,
                  productId,
                  productTitle: root.dataset.productTitle,
                }),
          });
          const contentType = response.headers.get("content-type") || "";
          const responseText = await response.text();
          let result = null;

          if (contentType.includes("application/json")) {
            try {
              result = JSON.parse(responseText);
            } catch (parseError) {
              console.error("Review API returned invalid JSON.", parseError);
            }
          }
          if (!response.ok) {
            throw new Error(
              (result && result.error) ||
                `Review service returned HTTP ${response.status}.`,
            );
          }
          if (!result) {
            console.error(
              "Review API returned a non-JSON response.",
              responseText.slice(0, 200),
            );
            throw new Error(root.dataset.submitError);
          }

          form.reset();
          form.classList.add("is-submitted");
          message.textContent = result.message || root.dataset.submitted;
          message.classList.add("is-success");
          if (result.reward?.code) {
            const reward = document.createElement("p");
            reward.className = "kr-review-form__reward";
            reward.textContent = `${result.reward.message} `;
            const code = document.createElement("strong");
            code.textContent = result.reward.code;
            reward.append(code);
            if (result.reward.discountUrl) {
              const link = document.createElement("a");
              link.href = result.reward.discountUrl;
              link.target = "_top";
              link.textContent = " Apply discount";
              reward.append(link);
            }
            message.append(reward);
          }
        } catch (error) {
          message.textContent =
            error instanceof Error ? error.message : root.dataset.submitError;
        } finally {
          submitButton.disabled = false;
        }
      });
    });
  };
  const start = () => {
    if (!window.KRReviewsApp?.proxyUrl) {
      window.addEventListener("kr-reviews:ready", start, { once: true });
      return;
    }
    init();
  };
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
  document.addEventListener("shopify:section:load", (event) =>
    init(event.target),
  );
})();
