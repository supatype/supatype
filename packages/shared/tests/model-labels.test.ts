import { describe, expect, it } from "vitest"
import { humanize, modelLabels } from "../src/index.js"

/** Type name, then the words an app shows for one record and for many when the project set none. */
const DERIVED_LABELS: ReadonlyArray<readonly [name: string, label: string, labelPlural: string]> = [
  ["Post", "Post", "Posts"],
  ["BlogPost", "Blog Post", "Blog Posts"],
  ["blog_post", "Blog post", "Blog posts"],
  ["ChildEducationExperience", "Child Education Experience", "Child Education Experiences"],
  ["Places", "Place", "Places"],
  ["Children", "Child", "Children"],
  ["ChildEducationExperiences", "Child Education Experience", "Child Education Experiences"],
  ["Person", "Person", "People"],
  ["Category", "Category", "Categories"],
  ["Status", "Status", "Statuses"],
  ["SiteData", "Site Data", "Site Data"],
  ["CustomerFeedback", "Customer Feedback", "Customer Feedback"],
  ["PageCache", "Page Cache", "Page Caches"],
]

describe("humanize", () => {
  it("splits at underscores and capitals and raises the first letter", () => {
    expect(humanize("blog_post")).toBe("Blog post")
    expect(humanize("BlogPost")).toBe("Blog Post")
    expect(humanize("title")).toBe("Title")
    expect(humanize("USD")).toBe("USD")
    expect(humanize("APIKey")).toBe("API Key")
    expect(humanize("oauth2Client")).toBe("Oauth2 Client")
  })

  it.each([
    ["FAQs", "FAQs"],
    ["URLs", "URLs"],
    ["imageURLs", "Image URLs"],
    ["HTMLBody", "HTML Body"],
    ["APIKey", "API Key"],
    ["userID", "User ID"],
    ["createdAt", "Created At"],
    ["blog_post", "Blog post"],
    ["Blog_Post", "Blog Post"],
  ])("reads %s as %s", (name, words) => {
    expect(humanize(name)).toBe(words)
  })
})

describe("modelLabels", () => {
  it.each(DERIVED_LABELS)("%s is labelled %s and %s when the project set nothing", (name, label, labelPlural) => {
    expect(modelLabels(name)).toEqual({ label, labelPlural })
    expect(modelLabels(name, { label: null, labelPlural: null })).toEqual({ label, labelPlural })
    expect(modelLabels(name, { label: "", labelPlural: "" })).toEqual({ label, labelPlural })
  })

  it("keeps the words the project set", () => {
    expect(modelLabels("BlogPost", { label: "Article", labelPlural: "Articles & more" })).toEqual({
      label: "Article",
      labelPlural: "Articles & more",
    })
  })

  it("inflects the plural from the singular the project set when only that was set", () => {
    expect(modelLabels("Thing", { label: "Entry" })).toEqual({ label: "Entry", labelPlural: "Entries" })
  })

  it("derives the singular when only the plural was set", () => {
    expect(modelLabels("BlogPost", { labelPlural: "Journal" })).toEqual({ label: "Blog Post", labelPlural: "Journal" })
  })
})
