/**
 * One article as the pipeline sees it, whichever source it came from (a feed, an official API, or a URL someone gave us).
 * Sources live in feeds.ts; the full text of a page is read by fulltext.ts. There is no news search API.
 */
export interface NewsArticle {
  url: string;
  title: string;
  /** The opening of the article (the first ~700 characters of its text, or the feed's own description when the page could not be read). */
  snippet: string | null;
  /**
   * More of the article's text for the model, a few thousand characters at most, or null when only the feed description is available.
   * Never stored: it is passed to the extraction prompt and dropped, so no publisher's article is kept in our database.
   */
  text?: string | null;
  publisher: string;
  publishedAt: Date;
  language: string | null;
  country: string | null;
  imageUrl: string | null;
  query: string;
}
