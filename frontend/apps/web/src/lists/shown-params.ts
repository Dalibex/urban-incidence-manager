import { useState } from 'react';

/**
 * The address whose page a staff list shows (#382). While the next page loads over the current one
 * (`isPlaceholderData`), the rows on screen are those of the address before, so an empty state
 * drawn from the new address would say the wrong thing for a moment: *There are no incidents yet*
 * right after *Clear filters*, or *Page 1 has no incidents* after *Go to the first page*. The empty
 * state reads this address instead, and stays as it was until the answer arrives.
 */
export function useShownParams(
  searchParams: URLSearchParams,
  isPlaceholderData: boolean,
): URLSearchParams {
  const current = searchParams.toString();
  const [shown, setShown] = useState(current);
  if (!isPlaceholderData && shown !== current) {
    setShown(current);
  }
  return isPlaceholderData ? new URLSearchParams(shown) : searchParams;
}
