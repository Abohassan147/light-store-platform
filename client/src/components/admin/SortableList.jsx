import { useState } from 'react';
import { ChevronDownIcon } from '../icons';

/* Reorderable list using arrow buttons plus native HTML5 drag-and-drop.

   No drag-and-drop library: the arrows alone are fully keyboard- and
   screen-reader-operable (which dnd-kit/react-beautiful-dnd only achieve with
   extra wiring), and native `draggable` covers the mouse case at zero bytes.

   The reorder is applied optimistically and ROLLED BACK if the request fails,
   because the alternative — waiting for the server before moving the row —
   makes a five-step reordering session feel broken. */

export default function SortableList({
  items = [],
  getKey = (item) => item._id,
  onReorder,
  renderItem,
  disabled = false,
  className = 'space-y-3',
}) {
  const [dragIndex, setDragIndex] = useState(null);
  const [overIndex, setOverIndex] = useState(null);
  const [pending, setPending] = useState(false);
  const [order, setOrder] = useState(null); // optimistic copy while saving

  const list = order ?? items;

  const commit = async (next) => {
    if (!onReorder) return;
    const previous = list;
    setOrder(next);
    setPending(true);
    try {
      await onReorder(next.map(getKey));
      // Drop the local copy: the parent now holds the server's own ordering
      setOrder(null);
    } catch {
      setOrder(previous); // rollback — the caller surfaces the error toast
      setTimeout(() => setOrder(null), 0);
    } finally {
      setPending(false);
    }
  };

  const move = (from, to) => {
    if (from === to || to < 0 || to >= list.length) return;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    commit(next);
  };

  const busy = disabled || pending;

  return (
    <ul className={className}>
      {list.map((item, index) => (
        <li
          key={getKey(item)}
          draggable={!busy}
          onDragStart={() => setDragIndex(index)}
          onDragEnd={() => {
            setDragIndex(null);
            setOverIndex(null);
          }}
          onDragOver={(e) => {
            e.preventDefault(); // required or the drop never fires
            setOverIndex(index);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragIndex !== null) move(dragIndex, index);
            setDragIndex(null);
            setOverIndex(null);
          }}
          className={`flex items-start gap-2 transition ${busy ? 'opacity-60' : ''} ${
            overIndex === index && dragIndex !== null && dragIndex !== index
              ? 'ring-2 ring-gold/40 ring-offset-2 ring-offset-night'
              : ''
          }`}
        >
          <div className="flex shrink-0 flex-col gap-1 pt-1">
            <button
              type="button"
              disabled={busy || index === 0}
              onClick={() => move(index, index - 1)}
              aria-label={`نقل «${item.name || item.title || ''}» للأعلى`}
              className="rounded border border-white/10 p-1 text-neutral-400 transition hover:border-gold/40 hover:text-gold disabled:opacity-25 disabled:hover:border-white/10"
            >
              <ChevronDownIcon className="h-3.5 w-3.5 rotate-180" />
            </button>
            <button
              type="button"
              disabled={busy || index === list.length - 1}
              onClick={() => move(index, index + 1)}
              aria-label={`نقل «${item.name || item.title || ''}» للأسفل`}
              className="rounded border border-white/10 p-1 text-neutral-400 transition hover:border-gold/40 hover:text-gold disabled:opacity-25 disabled:hover:border-white/10"
            >
              <ChevronDownIcon className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="min-w-0 flex-1">{renderItem(item, index)}</div>
        </li>
      ))}
    </ul>
  );
}
