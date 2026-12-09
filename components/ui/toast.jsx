"use client"

import * as React from "react"
import * as ToastPrimitives from "@radix-ui/react-toast"
import { cva } from "class-variance-authority"
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react"

import { cn } from "@/lib/utils"

const ToastProvider = ToastPrimitives.Provider

const VARIANT_META = {
  success: {
    Icon: CheckCircle2,
    iconWrap: "bg-emerald-100 text-emerald-700 ring-1 ring-emerald-500/25",
    close:
      "text-emerald-800/75 hover:bg-emerald-200/70 hover:text-emerald-950 focus:ring-emerald-500",
    action:
      "border-emerald-400/80 bg-white/80 text-emerald-950 hover:bg-emerald-100 focus:ring-emerald-500",
  },
  warning: {
    Icon: AlertTriangle,
    iconWrap: "bg-amber-100 text-amber-700 ring-1 ring-amber-500/25",
    close:
      "text-amber-800/75 hover:bg-amber-200/70 hover:text-amber-950 focus:ring-amber-500",
    action:
      "border-amber-400/80 bg-white/80 text-amber-950 hover:bg-amber-100 focus:ring-amber-500",
  },
  error: {
    Icon: XCircle,
    iconWrap: "bg-red-100 text-red-700 ring-1 ring-red-500/25",
    close:
      "text-red-800/75 hover:bg-red-200/70 hover:text-red-950 focus:ring-red-500",
    action:
      "border-red-400/80 bg-white/80 text-red-950 hover:bg-red-100 focus:ring-red-500",
  },
  info: {
    Icon: Info,
    iconWrap: "bg-sky-100 text-sky-700 ring-1 ring-sky-500/25",
    close:
      "text-sky-800/75 hover:bg-sky-200/70 hover:text-sky-950 focus:ring-sky-500",
    action:
      "border-sky-400/80 bg-white/80 text-sky-950 hover:bg-sky-100 focus:ring-sky-500",
  },
}

const ToastVariantContext = React.createContext("info")

function normalizeToastVariant(variant) {
  if (variant === "destructive" || variant === "error") return "error"
  if (variant === "success") return "success"
  if (variant === "warning") return "warning"
  return "info"
}

const ToastViewport = React.forwardRef(({ className, ...props }, ref) => (
  <ToastPrimitives.Viewport
    ref={ref}
    dir="rtl"
    className={cn(
      "pointer-events-none fixed top-0 left-0 right-0 z-[1000] flex max-h-screen w-full flex-col-reverse gap-2.5 pb-3 pt-[max(0.75rem,calc(env(safe-area-inset-top,0px)+0.5rem))] pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:bottom-0 sm:left-0 sm:right-auto sm:top-auto sm:w-full sm:max-w-[440px] sm:flex-col sm:p-5 sm:pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pl-[max(1.25rem,env(safe-area-inset-left,0px))]",
      className
    )}
    {...props}
  />
))
ToastViewport.displayName = ToastPrimitives.Viewport.displayName

const toastVariants = cva(
  "ert-toast group pointer-events-auto relative flex w-full items-start gap-3 overflow-hidden rounded-xl border-2 px-4 py-3.5 text-right backdrop-blur-md",
  {
    variants: {
      variant: {
        default: "border-sky-500 bg-sky-50 text-slate-900",
        info: "border-sky-500 bg-sky-50 text-slate-900",
        success: "border-emerald-500 bg-emerald-50 text-emerald-950",
        warning: "border-amber-500 bg-amber-50 text-amber-950",
        error: "border-red-500 bg-red-50 text-red-950",
        destructive: "border-red-500 bg-red-50 text-red-950",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const Toast = React.forwardRef(({ className, variant, ...props }, ref) => {
  const normalized = normalizeToastVariant(variant)
  return (
    <ToastVariantContext.Provider value={normalized}>
      <ToastPrimitives.Root
        ref={ref}
        dir="rtl"
        data-variant={normalized}
        className={cn(toastVariants({ variant: normalized }), className)}
        {...props}
      />
    </ToastVariantContext.Provider>
  )
})
Toast.displayName = ToastPrimitives.Root.displayName

const ToastIcon = React.forwardRef(({ className, variant: variantProp, ...props }, ref) => {
  const contextVariant = React.useContext(ToastVariantContext)
  const normalized = variantProp ? normalizeToastVariant(variantProp) : contextVariant
  const { Icon, iconWrap } = VARIANT_META[normalized] || VARIANT_META.info

  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={cn(
        "mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg",
        iconWrap,
        className
      )}
      {...props}
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={2.25} />
    </span>
  )
})
ToastIcon.displayName = "ToastIcon"

const ToastAction = React.forwardRef(({ className, ...props }, ref) => {
  const variant = React.useContext(ToastVariantContext)
  const meta = VARIANT_META[variant] || VARIANT_META.info

  return (
    <ToastPrimitives.Action
      ref={ref}
      className={cn(
        "inline-flex h-8 shrink-0 items-center justify-center rounded-lg border px-3 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:pointer-events-none disabled:opacity-50",
        meta.action,
        className
      )}
      {...props}
    />
  )
})
ToastAction.displayName = ToastPrimitives.Action.displayName

const ToastClose = React.forwardRef(({ className, ...props }, ref) => {
  const variant = React.useContext(ToastVariantContext)
  const meta = VARIANT_META[variant] || VARIANT_META.info

  return (
    <ToastPrimitives.Close
      ref={ref}
      aria-label="סגור התראה"
      className={cn(
        "mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1",
        meta.close,
        className
      )}
      toast-close=""
      {...props}
    >
      <X className="h-4 w-4" strokeWidth={2.25} />
    </ToastPrimitives.Close>
  )
})
ToastClose.displayName = ToastPrimitives.Close.displayName

const ToastTitle = React.forwardRef(({ className, ...props }, ref) => (
  <ToastPrimitives.Title
    ref={ref}
    className={cn("text-sm font-bold leading-snug break-words", className)}
    {...props}
  />
))
ToastTitle.displayName = ToastPrimitives.Title.displayName

const ToastDescription = React.forwardRef(({ className, ...props }, ref) => (
  <ToastPrimitives.Description
    ref={ref}
    className={cn(
      "text-[13px] leading-relaxed opacity-90 break-words [overflow-wrap:anywhere]",
      className
    )}
    {...props}
  />
))
ToastDescription.displayName = ToastPrimitives.Description.displayName

export {
  ToastProvider,
  ToastViewport,
  Toast,
  ToastIcon,
  ToastTitle,
  ToastDescription,
  ToastClose,
  ToastAction,
  normalizeToastVariant,
}
