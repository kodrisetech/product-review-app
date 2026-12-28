import type { HTMLAttributes, ReactNode, RefAttributes } from "react";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "s-app-nav": HTMLAttributes<HTMLElement>;
      "ui-modal": HTMLAttributes<HTMLElement> &
        RefAttributes<HTMLElement> & {
          id?: string;
          src?: string;
          variant?: "small" | "base" | "large" | "max";
          children?: ReactNode;
        };
      "ui-title-bar": HTMLAttributes<HTMLElement> & {
        title?: string;
        children?: ReactNode;
      };
    }
  }
}
