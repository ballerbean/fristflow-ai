"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef } from "react";

interface Props {
  images: string[];
  index: number;
  title: string;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}

/** 纯 React 灯箱：Esc 关闭、左右方向键切换、Tab 焦点陷阱，打开时锁滚动并把焦点交给关闭按钮。 */
export default function Lightbox({ images, index, title, onClose, onIndexChange }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef<Element | null>(null);

  useEffect(() => {
    restoreFocusRef.current = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (restoreFocusRef.current instanceof HTMLElement) {
        restoreFocusRef.current.focus();
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "Tab") {
        const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        );
        if (focusables && focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        }
        return;
      }
      if (images.length < 2) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onIndexChange((index - 1 + images.length) % images.length);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onIndexChange((index + 1) % images.length);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [images.length, index, onClose, onIndexChange]);

  const go = (offset: number) => {
    onIndexChange((index + offset + images.length) % images.length);
  };

  return (
    <div className="lightbox" onClick={onClose} role="presentation">
      <div
        aria-label={`${title} 图片预览`}
        aria-modal="true"
        className="lightbox__dialog"
        onClick={(event) => event.stopPropagation()}
        ref={dialogRef}
        role="dialog"
      >
        <button
          aria-label="关闭图片预览"
          className="lightbox__close"
          onClick={onClose}
          ref={closeRef}
          type="button"
        >
          关闭
        </button>
        {images.length > 1 && (
          <button
            aria-label="上一张图片"
            className="lightbox__nav lightbox__nav--prev"
            onClick={() => go(-1)}
            type="button"
          >
            上一张
          </button>
        )}
        <figure className="lightbox__figure">
          <img
            alt={`${title} 图片 ${index + 1}`}
            className="lightbox__image"
            src={images[index]}
          />
          <figcaption className="lightbox__caption">
            {title} · {index + 1} / {images.length}
          </figcaption>
        </figure>
        {images.length > 1 && (
          <button
            aria-label="下一张图片"
            className="lightbox__nav lightbox__nav--next"
            onClick={() => go(1)}
            type="button"
          >
            下一张
          </button>
        )}
      </div>
    </div>
  );
}
