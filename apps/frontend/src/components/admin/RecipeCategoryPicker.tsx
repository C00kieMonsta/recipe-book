import { useState } from "react";

interface Props {
  options: string[];
  value: string[];
  onChange: (categories: string[]) => void | Promise<void>;
}

export default function RecipeCategoryPicker({ options, value, onChange }: Props) {
  const [saving, setSaving] = useState(false);

  const toggle = async (category: string) => {
    const next = value.includes(category) ? value.filter((item) => item !== category) : [...value, category];
    if (!next.length || saving) return;
    setSaving(true);
    try {
      await onChange(next);
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="relative w-full max-w-sm">
      <summary className="input-field cursor-pointer">{value.join(", ")}</summary>
      <fieldset aria-label="Catégories" disabled={saving} className="absolute z-20 mt-1 grid max-h-60 w-full gap-1 overflow-y-auto rounded-md border bg-background p-2 shadow-md">
        {[...new Set([...options, ...value])].map((category) => (
          <label key={category} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted">
            <input
              type="checkbox"
              checked={value.includes(category)}
              disabled={value.length === 1 && value[0] === category}
              onChange={() => void toggle(category)}
            />
            {category}
          </label>
        ))}
      </fieldset>
    </details>
  );
}
