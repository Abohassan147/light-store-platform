import { useEffect, useState } from 'react';

/* Live media-query state. Used to keep heavy elements OUT of the tree
   entirely instead of hiding them with CSS — a display:none <img> is still
   fetched by some browsers (and always is when the file sits in the HTTP
   cache), so hiding alone would still cost phone users the download. */
export default function useMediaQuery(query) {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(query).matches
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mql = window.matchMedia(query);
    const update = () => setMatches(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, [query]);

  return matches;
}
