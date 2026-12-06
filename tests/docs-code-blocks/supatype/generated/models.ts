// The file `supatype generate` writes for the reader's project, as the forms and tables docs import
// it with `../supatype/generated/models`: one model, `posts`, in the shape the generator writes.
export const models = {
  version: 1,
  models: [
    {
      name: "Post",
      tableName: "posts",
      label: "post",
      labelPlural: "posts",
      primaryKey: ["id"],
      listColumns: ["title", "published"],
      searchFields: ["title", "body"],
      defaultSort: { field: "title", direction: "asc" },
      singleton: false,
      primaryKeyTyped: false,
      fields: [
        { name: "id", label: "Id", widget: "uuid", required: true, readOnly: true, localized: false, showInList: false, filterable: false, sortable: false },
        { name: "title", label: "Title", widget: "text", required: true, readOnly: false, localized: false, showInList: true, filterable: false, sortable: true },
        { name: "body", label: "Body", widget: "textarea", required: false, readOnly: false, localized: false, showInList: false, filterable: false, sortable: false },
        { name: "published", label: "Published", widget: "boolean", required: false, readOnly: false, localized: false, showInList: true, filterable: true, sortable: true },
      ],
    },
  ],
} as const
