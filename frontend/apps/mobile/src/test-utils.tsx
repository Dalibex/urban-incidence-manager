import type { ApiFailure, ApiResult } from '@urbanpulse/api-client';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { TextInput } from 'react-native';

import { createQueryClient } from './query-client';

/** Renders with a cache of its own, so no test sees the data of another; retries do not wait. */
export async function renderWithQueries(ui: ReactElement) {
  const queryClient = createQueryClient({ retryDelay: 0 });
  // An infinite gcTime schedules no garbage collection timer, which would outlive the test.
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity },
  });
  await render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  return queryClient;
}

export function ok<T>(data: T): ApiResult<T> {
  return { ok: true, data };
}

/** The only page of a paginated listing, as the API answers it when everything fits in one. */
export function onePage<T>(content: T[]) {
  return {
    content,
    page: {
      number: 0,
      size: 100,
      totalElements: content.length,
      totalPages: content.length === 0 ? 0 : 1,
    },
  };
}

export function failed<T>(failure: ApiFailure): ApiResult<T> {
  return { ok: false, failure };
}

/**
 * Records which text inputs get focus through their ref. Jest has no focus: the mocked TextInput
 * only counts the calls of `focus()`. Returns the labels of the inputs focused so far, in order.
 */
export function trackFocus() {
  const focus = jest.spyOn(TextInput.prototype, 'focus').mockClear();
  return () =>
    focus.mock.contexts.map(
      (input: { props: { accessibilityLabel?: string } }) => input.props.accessibilityLabel,
    );
}
