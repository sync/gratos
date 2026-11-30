/** @gqlType */
class Viewer {
  /**
   * An "algorithmically generated" feed of posts.
   *
   * **Note:** Due to the extreme complexity of this algorithm, it can be slow.
   * It is recommended to use `@stream` to avoid blocking the client.
   * @gqlField
   */
  async *feed(ctx: Ctx): AsyncIterable<Post> {
    const rows = await DB.selectPosts(ctx.vc);
    for (const row of rows) {
      // Simulate a slow algorithm
      await new Promise((resolve) => setTimeout(resolve, 500));
      yield new Post(row);
    }
  }
}

/** @gqlType */
class Post {
  /** @gqlField */
  id: string;
  /** @gqlField */
  title: string;
  /** @gqlField */
  content: string;

  constructor(row: PostRow) {
    this.id = row.id;
    this.title = row.title;
    this.content = row.content;
  }
}

/** @gqlQueryField */
export function viewer(): Viewer {
  return new Viewer();
}

/** @gqlContext */
type Ctx = { vc: ViewerContext };

type ViewerContext = { userId: string };
type PostRow = { id: string; title: string; content: string };

declare const DB: {
  selectPosts(vc: ViewerContext): Promise<Array<PostRow>>;
};
