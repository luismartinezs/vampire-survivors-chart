/**
 * Editable combobox with list and inline autocomplete, after the WAI-ARIA APG
 * example "combobox-autocomplete-both":
 *
 *   - typing filters the options to those that start with the text and
 *     completes the first one inline (the completed part stays selected);
 *   - Down/Up open the list and move visual focus through it, wrapping, while
 *     DOM focus stays in the textbox (aria-activedescendant);
 *   - Enter, a click or leaving the field takes the highlighted option;
 *   - Escape closes the list, or clears the field when it is closed;
 *   - the button (out of the tab order) opens the full list for touch users.
 *
 * Options are the listbox's [role=option] elements, each with data-value and
 * data-label. `onCommit` gets the chosen value, or "" when the field is cleared.
 */

export type TCombobox = {
  /** Show `value` (or nothing) without calling onCommit. */
  setValue(value: string): void;
};

export function initCombobox(opts: {
  input: HTMLInputElement;
  button: HTMLElement;
  listbox: HTMLElement;
  onCommit: (value: string) => void;
}): TCombobox {
  const { input, button, listbox, onCommit } = opts;
  const options = Array.from(listbox.querySelectorAll<HTMLElement>("[role=option]"));
  const labelOf = (option: HTMLElement) => option.dataset.label!;
  const byValue = new Map(options.map((o) => [o.dataset.value!, o]));

  let shown = options;
  /** The highlighted option: aria-selected, and the one Enter or blur takes. */
  let current: HTMLElement | null = null;
  /** Visual focus is in the list (arrows moved it there). */
  let listFocus = false;
  let committed = "";
  /** What the visitor typed (the filter); the rest of the field is completion. */
  let typed = "";

  const isOpen = () => !listbox.hidden;

  function setExpanded(open: boolean) {
    listbox.hidden = !open;
    input.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-expanded", String(open));
  }

  function highlight(option: HTMLElement | null, moveListFocus: boolean) {
    current?.removeAttribute("aria-selected");
    current = option;
    listFocus = moveListFocus && option !== null;
    if (option) {
      option.setAttribute("aria-selected", "true");
      option.scrollIntoView({ block: "nearest" });
    }
    if (listFocus) {
      input.setAttribute("aria-activedescendant", option!.id);
      // As in the APG example, the field shows the focused option, typed part unselected.
      input.value = labelOf(option!);
      const keep = labelOf(option!).toLowerCase().startsWith(typed.toLowerCase()) ? typed.length : 0;
      input.setSelectionRange(keep, input.value.length);
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  function filter(text: string) {
    typed = text;
    const prefix = text.toLowerCase();
    shown = options.filter((o) => labelOf(o).toLowerCase().startsWith(prefix));
    for (const option of options) option.hidden = !shown.includes(option);
  }

  function open() {
    if (shown.length > 0) setExpanded(true);
  }

  function close() {
    setExpanded(false);
    highlight(null, false);
  }

  function commit(option: HTMLElement | null) {
    const value = option?.dataset.value ?? "";
    input.value = option ? labelOf(option) : "";
    close();
    if (value !== committed) {
      committed = value;
      onCommit(value);
    }
  }

  /** Back to the committed option's label (text that matched nothing is dropped). */
  function revert() {
    input.value = committed ? labelOf(byValue.get(committed)!) : "";
    close();
  }

  input.addEventListener("input", (e) => {
    typed = input.value;
    filter(typed);
    if (typed === "" || shown.length === 0) {
      highlight(null, false);
      if (shown.length === 0) setExpanded(false);
      else open();
      return;
    }
    const first = shown[0];
    // Complete inline only when typing forward, not while deleting.
    const deleting = (e as InputEvent).inputType?.startsWith("delete");
    if (!deleting) {
      input.value = labelOf(first);
      input.setSelectionRange(typed.length, input.value.length);
    }
    highlight(first, false);
    open();
  });

  input.addEventListener("keydown", (e) => {
    switch (e.key) {
      case "ArrowDown": {
        if (e.altKey) {
          if (input.value === "") filter("");
          open();
          break;
        }
        if (!isOpen()) {
          if (input.value === "") filter("");
          open();
          highlight(shown[0] ?? null, true);
        } else {
          // From the highlighted suggestion (typed or arrowed to), as in the APG example.
          const i = current ? shown.indexOf(current) : -1;
          highlight(shown[(i + 1) % shown.length] ?? null, true);
        }
        break;
      }
      case "ArrowUp": {
        if (!isOpen()) {
          if (input.value === "") filter("");
          open();
          highlight(shown.at(-1) ?? null, true);
        } else {
          const i = current ? shown.indexOf(current) : 0;
          highlight(shown[(i - 1 + shown.length) % shown.length] ?? null, true);
        }
        break;
      }
      case "Enter":
        if (current) commit(current);
        else if (input.value === "") commit(null);
        else revert();
        break;
      case "Escape":
        if (isOpen()) {
          close();
        } else {
          filter("");
          commit(null);
        }
        break;
      case "Home":
      case "End":
      case "ArrowLeft":
      case "ArrowRight":
        // Visual focus returns to the textbox; the key moves the caret as usual.
        if (listFocus) highlight(current, false);
        return;
      default:
        return;
    }
    e.preventDefault();
  });

  input.addEventListener("blur", () => {
    if (current && (listFocus || isOpen())) commit(current);
    else if (input.value === "") commit(null);
    else revert();
  });

  button.addEventListener("click", () => {
    if (isOpen()) {
      close();
    } else {
      filter("");
      open();
      highlight(committed ? byValue.get(committed)! : null, Boolean(committed));
    }
    input.focus();
  });

  // Pressing the list or the button must not blur the input (its blur would
  // commit or close first). The choice itself waits for the click, so a
  // finger that drags to scroll the list picks nothing.
  for (const el of [listbox, button]) el.addEventListener("mousedown", (e) => e.preventDefault());
  listbox.addEventListener("click", (e) => {
    const option = (e.target as Element).closest<HTMLElement>("[role=option]");
    if (option) commit(option);
  });

  return {
    setValue(value) {
      const option = byValue.get(value);
      committed = option ? value : "";
      if (document.activeElement !== input) input.value = option ? labelOf(option) : "";
    },
  };
}
