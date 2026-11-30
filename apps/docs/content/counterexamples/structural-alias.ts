/** @gqlType */
type User = {
  /** @gqlField */
  name: string;
};

type Admin = User;

/** @gqlType */
type Post = {
  /** @gqlField */
  author: Admin; // <-- Gratos cannot infer the name of this type
};
