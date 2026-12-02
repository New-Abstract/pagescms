/**
 * Photos inside a text: an image that shows its upload state while it is being
 * uploaded, and (simple mode) can link somewhere as a whole and sit next to the text.
 */

import { mergeAttributes } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { PHOTO_PLACES } from "./site-extensions";


export const UploadableImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      uploadId: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-upload-id"),
        renderHTML: (attributes: { uploadId?: string | null }) =>
          attributes.uploadId ? { "data-upload-id": attributes.uploadId } : {},
      },
      uploading: {
        default: false,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-uploading") === "true",
        renderHTML: (attributes: { uploading?: boolean }) =>
          attributes.uploading ? { "data-uploading": "true" } : {},
      },
      uploadError: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute("data-upload-error"),
        renderHTML: (attributes: { uploadError?: string | null }) =>
          attributes.uploadError ? { "data-upload-error": attributes.uploadError } : {},
      },
    };
  },
});

// Simple mode: a photo in the text can link somewhere as a whole: <a href="..."><img></a>.
export const LinkableImage = UploadableImage.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      href: {
        default: null,
        parseHTML: (element: HTMLElement) => element.closest("a")?.getAttribute("href") ?? null,
        renderHTML: () => ({}),
      },
      // Next to the text (left/right), small in the middle, or full width (null).
      place: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          PHOTO_PLACES.find((name) => element.classList.contains(name)) ?? null,
        renderHTML: (attributes: { place?: string | null }) =>
          attributes.place && (PHOTO_PLACES as readonly string[]).includes(attributes.place)
            ? { class: attributes.place }
            : {},
      },
    };
  },
  renderHTML({ node, HTMLAttributes }) {
    const img = ["img", mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)] as const;
    return node.attrs.href ? ["a", { href: node.attrs.href }, img] : img;
  },
});


export type UploadableImageAttrs = {
  src?: unknown;
  alt?: unknown;
  title?: unknown;
  uploadId?: unknown;
  uploading?: unknown;
  uploadError?: unknown;
  [key: string]: unknown;
};

export const toUploadableAttrs = (attrs: unknown): UploadableImageAttrs => {
  if (!attrs || typeof attrs !== "object") return {};
  return attrs as UploadableImageAttrs;
};
