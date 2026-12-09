"use client";

import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl text-xs font-semibold transition-[background-color,border-color,color,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.985] select-none",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground border border-primary shadow-[0_2px_8px_-2px_rgba(184,90,43,0.3)] hover:bg-primary-hover hover:border-primary-hover hover:-translate-y-[0.5px]",
        amber:
          "bg-accent text-accent-foreground border border-accent-border shadow-[0_1px_4px_-2px_rgba(217,119,6,0.14)] hover:bg-[#FEF1D6] hover:text-[#92400E] hover:border-[#EBB96A] hover:-translate-y-[0.5px]",
        secondary:
          "bg-secondary text-secondary-foreground border border-border hover:bg-[#EFECE6] hover:text-foreground",
        outline:
          "bg-background text-[#3F3F3C] border border-border shadow-[0_1px_2px_rgba(21,21,20,0.03)] hover:bg-[#FAF9F6] hover:border-ring hover:text-foreground",
        ghost:
          "bg-transparent text-muted-foreground hover:bg-secondary hover:text-foreground",
        destructive:
          "bg-destructive text-destructive-foreground border border-destructive shadow-xs hover:bg-[#DC2626]",
        destructiveOutline:
          "bg-background text-[#B91C1C] border border-[#FECACA] hover:bg-[#FEF2F2]",
      },
      size: {
        xs: "h-7 px-2.5 text-[11px] rounded-lg",
        sm: "h-8 px-3 text-xs rounded-xl",
        default: "h-9 px-4 text-xs rounded-xl",
        lg: "h-11 px-5 text-sm rounded-2xl font-bold",
        pill: "h-8 px-3.5 text-xs rounded-full",
        icon: "h-8 w-8 rounded-full p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
);
Button.displayName = "Button";
