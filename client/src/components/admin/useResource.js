import { useCallback, useEffect, useRef, useState } from 'react';
import { apiErrorMessage } from '../../api/axios';

/* The `useState(null) + useEffect + load()` block copy-pasted into all twelve
   admin pages, in one place.

   Beyond removing the duplication it fixes two habits the copies shared:

   - Every mutation called load() and refetched the whole collection, so
     toggling one switch re-downloaded every service. patchItem/removeItem
     update the item in place instead.
   - A response arriving after the component unmounted (or after a newer
     request) called setState anyway. The generation counter drops stale
     responses, so a fast filter change cannot be overwritten by a slow
     earlier one landing late. */

export default function useResource(fetcher, deps = [], { immediate = true } = {}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(immediate);
  const [error, setError] = useState('');

  const generation = useRef(0);
  const alive = useRef(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    const mine = (generation.current += 1);
    setLoading(true);
    setError('');
    try {
      const result = await fetcherRef.current();
      if (!alive.current || mine !== generation.current) return null;
      setData(result);
      return result;
    } catch (err) {
      if (!alive.current || mine !== generation.current) return null;
      setError(apiErrorMessage(err, err?.message || 'تعذر تحميل البيانات'));
      return null;
    } finally {
      if (alive.current && mine === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (immediate) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  /* Replace one item of a list response without a round trip. `id` is matched
     against _id so callers pass the server's own identifier. */
  const patchItem = useCallback((id, next) => {
    setData((current) => {
      if (!Array.isArray(current)) return current;
      return current.map((item) =>
        String(item?._id) === String(id)
          ? typeof next === 'function'
            ? next(item)
            : { ...item, ...next }
          : item
      );
    });
  }, []);

  const removeItem = useCallback((id) => {
    setData((current) =>
      Array.isArray(current) ? current.filter((item) => String(item?._id) !== String(id)) : current
    );
  }, []);

  return { data, setData, loading, error, setError, reload, patchItem, removeItem };
}
