/**
 * A description of my union.
 * @gqlUnion
 */
type MyUnion = User | Post;

/** @gqlType */
class User {
  __typename = "User" as const;
  /** @gqlField */
  name: string;

  constructor(name: string) {
    this.name = name;
  }
}

/** @gqlType */
class Post {
  __typename = "Post" as const;
  /** @gqlField */
  content: string;

  /** @gqlField */
  author: User;

  constructor(content: string, author: User) {
    this.content = content;
    this.author = author;
  }
}
