/** Anything with a name. @gqlInterface */
interface Named {
  /** @gqlField */
  readonly name: string;
}

/** A person using the app. @gqlType */
export class User implements Named {
  readonly __typename = "User" as const;
  /** @gqlField */
  readonly name: string = "Ada";
}

/** A team of users. @gqlType */
export class Team implements Named {
  readonly __typename = "Team" as const;
  /** @gqlField */
  readonly name: string = "Core";
}

/** Everything with a name. @gqlQueryField */
export function named(): Array<Named> {
  return [new User(), new Team()];
}
