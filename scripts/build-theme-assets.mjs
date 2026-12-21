import { readFile, writeFile } from "node:fs/promises";
import { transform } from "esbuild";

const projectDirectory = new URL("../", import.meta.url);
const extensionDirectory = new URL(
  "extensions/kr-reviews-widget/",
  projectDirectory,
);
const sourceDirectory = new URL("app/storefront/", projectDirectory);
const assetDirectory = new URL("assets/", extensionDirectory);

const [reviewStyles, formStyles, reviewScript, carouselScript] =
  await Promise.all([
    readFile(new URL("reviews-display.css", sourceDirectory), "utf8"),
    readFile(new URL("review-form.css", sourceDirectory), "utf8"),
    readFile(new URL("reviews-display.js", sourceDirectory), "utf8"),
    readFile(new URL("review-carousel.js", sourceDirectory), "utf8"),
  ]);

const [storefrontScript, carouselBundle] = await Promise.all([
  transform(reviewScript, {
    minify: true,
    target: "es2020",
    legalComments: "none",
  }),
  transform(carouselScript, {
    minify: true,
    target: "es2020",
    legalComments: "none",
  }),
]);

await Promise.all([
  writeFile(
    new URL("review-form.css", assetDirectory),
    `${formStyles.trim()}\n`,
  ),
  writeFile(
    new URL("reviews-display.css", assetDirectory),
    `${reviewStyles.trim()}\n\n${formStyles.trim()}\n`,
  ),
  writeFile(
    new URL("reviews-display.js", assetDirectory),
    `${storefrontScript.code}\n`,
  ),
  writeFile(
    new URL("review-carousel.js", assetDirectory),
    `${carouselBundle.code}\n`,
  ),
]);
