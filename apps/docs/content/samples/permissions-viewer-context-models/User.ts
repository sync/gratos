/** @gqlType */
class User {
  constructor(private vc: VC /* ... other fields */) {}

  /** @gqlField */
  post(): Post {
    return new Post(this.vc);
  }
}

/** @gqlType */
class Post {
  constructor(private vc: VC /* ... other fields */) {}

  /** @gqlField */
  title(): string {
    return readPostTitle(this.vc);
  }
}

/** @gqlContext */
type VC = { userId: string | null };

declare function readPostTitle(vc: VC): string;
