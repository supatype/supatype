/**
 * The tables the skill's recipes read and write, in the shape `supatype generate` emits them.
 * Kept apart from ../../schema.d.ts, which stands for the docs pages' project.
 */
import "@supatype/client"

declare module "@supatype/client" {
  interface SupatypeModels {
    task: {
      Row: { id: string; title: string; done: boolean; created_at: string }
      Insert: { id?: string; title: string; done?: boolean; created_at?: string }
      Update: { id?: string; title?: string; done?: boolean }
      Relationships: []
    }
    message: {
      Row: { id: string; room: string; body: string; created_at: string }
      Insert: { id?: string; room: string; body: string }
      Update: { room?: string; body?: string }
      Relationships: []
    }
    article: {
      Row: { id: string; title: string; published_at: string | null }
      Insert: { id?: string; title: string; published_at?: string | null }
      Update: { title?: string; published_at?: string | null }
      Drafts: true
      Relationships: []
    }
  }
}
