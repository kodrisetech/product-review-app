import block from "../extensions/kr-reviews-widget/blocks/reviews_display.liquid?raw";
import form from "../extensions/kr-reviews-widget/snippets/review-form.liquid?raw";
import locale from "../extensions/kr-reviews-widget/locales/en.default.json";
import formScript from "../extensions/kr-reviews-widget/assets/review-form.js?raw";

// Use the extension's markup, substituting sample values for its Liquid bindings.
const dialog = form
  .slice(form.indexOf("<dialog"), form.indexOf("</dialog>") + 9)
  .replace(/{% for value .*?%}([\s\S]*?){% endfor %}/, (_, star: string) =>
    [1, 2, 3, 4, 5]
      .map((n) =>
        star
          .replaceAll("{{ value }}", String(n))
          .replace("rating: value", "rating: " + n),
      )
      .join(""),
  );
const markup = block
  .slice(block.indexOf("<section"), block.indexOf("</section>") + 10)
  .replace(/{% render 'review-form'.*?%}/, () => dialog)
  .replace(/{%.*?%}/g, "")
  .replace(/{{ '([\w.]+)' \| t(.*?)}}/g, (_, key: string, args: string) => {
    const label = key
      .split(".")
      .reduce<unknown>(
        (obj, part) => (obj as Record<string, unknown>)[part],
        locale,
      );
    return String(label)
      .replace("{{ rating }}", args.match(/rating: (\d+)/)?.[1] || "__RATING__")
      .replace("{{ count }}", "__COUNT__");
  })
  .replace(/{{ (.*?) }}/g, (_, key: string) =>
    key.includes("max_height") ? "600" : "Preview",
  );

export const previewAssets = { markup, formScript, locale };
