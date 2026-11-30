/** @gqlType */
class User {
  private vc: VC;

  constructor(vc: VC /* ... other fields */) {
    this.vc = vc;
  }

  /** @gqlField */
  post(): Post {
    return new Post(this.vc);
  }
}

/** @gqlType */
class Post {
  private vc: VC;

  constructor(vc: VC /* ... other fields */) {
    this.vc = vc;
  }

  /** @gqlField */
  title(): string {
    return readPostTitle(this.vc);
  }
}

/** @gqlContext */
type VC = { userId: string | null };

declare function readPostTitle(vc: VC): string;
