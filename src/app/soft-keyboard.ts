/**
 * A phone's own keyboard, for text boxes that are drawn on the canvas.
 *
 * Phones only show one for a real input element, focused from a tap. So tapping
 * a drawn box focuses an invisible input, and what is typed there is copied to
 * the box. A real keyboard never needs this: keys go straight to the open view.
 */
import { inRect } from '../ui/kit';
import type { TextField } from '../ui/meta-views';

export class SoftKeyboard {
  private input = document.createElement('input');
  private active: TextField | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    /** The text box on screen right now, if any. */
    private field: () => TextField | null,
    toVirtual: (e: MouseEvent) => { x: number; y: number },
  ) {
    const { input } = this;
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'characters');
    input.setAttribute('enterkeyhint', 'done');
    input.setAttribute('aria-label', 'Text');
    // 16px or more, or iOS zooms the page in on focus.
    input.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;pointer-events:none;user-select:text;-webkit-user-select:text';
    document.body.append(input);

    let touch = false;
    canvas.addEventListener('pointerdown', e => { touch = e.pointerType === 'touch'; });
    // click, not pointerup: it comes after the canvas has taken the focus for itself.
    canvas.addEventListener('click', e => {
      const box = this.field();
      const p = toVirtual(e);
      if (!touch || !box || !inRect(box.rect(), p.x, p.y)) return;
      input.value = box.text();
      input.focus();
      this.active = box;
      box.raise(true);
    });
    input.addEventListener('input', () => this.active?.set(input.value));
    input.addEventListener('blur', () => { this.active?.raise(false); this.active = null; });
    // Letters arrive through the input; only Enter and Esc go on to the game.
    input.addEventListener('keydown', e => { if (e.key !== 'Enter' && e.key !== 'Escape') e.stopPropagation(); });
  }

  /** Put the keyboard away once its box has gone. */
  update(): void {
    if (this.active && this.field() !== this.active) this.input.blur();
  }
}
