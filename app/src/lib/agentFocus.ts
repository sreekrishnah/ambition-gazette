const EVENT = "gazzy:focus-story";

// The story to show when the Today list mounts after the agent navigated there.
let pendingStoryId: string | null = null;

/** The voice agent is discussing this story: the Today list should open, scroll to and highlight it. */
export function focusStory(storyId: string): void {
  pendingStoryId = storyId;
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: storyId }));
}

/** Returns the story waiting to be shown, once. */
export function takePendingStory(): string | null {
  const id = pendingStoryId;
  pendingStoryId = null;
  return id;
}

/** Calls onFocus for every story the agent focuses. Returns the unsubscribe function. */
export function onStoryFocus(onFocus: (storyId: string) => void): () => void {
  const listener = (e: Event) => onFocus((e as CustomEvent<string>).detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
