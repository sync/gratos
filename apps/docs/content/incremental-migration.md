# Incremental migration

For an existing application, a key requirement of adopting any new solution is that it can be adopted incrementally. [Gradual annotation](/docs/gradual-annotation) is how to do that with Gratos; its page describes it in detail, with its workflow.

Add Gratos annotations to your code until Gratos sees every type and field of your existing schema, while your current server keeps serving it. Then switch every request to Gratos' schema.
