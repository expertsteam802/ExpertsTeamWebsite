export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      agent_project_analytics_daily: {
        Row: {
          day: string
          errors: number
          project_id: string
          updated_at: string
          views: number
        }
        ComputedFields: never
        Insert: {
          day: string
          errors?: number
          project_id: string
          updated_at?: string
          views?: number
        }
        Update: {
          day?: string
          errors?: number
          project_id?: string
          updated_at?: string
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_analytics_daily_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_asset_staging: {
        Row: {
          created_at: string
          file_path: string
          import_id: string
          mime_type: string
          project_id: string
          sha256: string
          size_bytes: number
          storage_path: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_path: string
          import_id: string
          mime_type?: string
          project_id: string
          sha256: string
          size_bytes: number
          storage_path: string
          user_id: string
        }
        Update: {
          created_at?: string
          file_path?: string
          import_id?: string
          mime_type?: string
          project_id?: string
          sha256?: string
          size_bytes?: number
          storage_path?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_asset_staging_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_assets: {
        Row: {
          file_path: string
          id: string
          mime_type: string
          project_id: string
          sha256: string
          size_bytes: number
          storage_path: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          file_path: string
          id?: string
          mime_type?: string
          project_id: string
          sha256: string
          size_bytes: number
          storage_path: string
          updated_at?: string
          user_id: string
        }
        Update: {
          file_path?: string
          id?: string
          mime_type?: string
          project_id?: string
          sha256?: string
          size_bytes?: number
          storage_path?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_assets_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_build_logs: {
        Row: {
          created_at: string
          environment: string
          id: string
          message: string
          project_id: string
          release_id: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          environment: string
          id?: string
          message?: string
          project_id: string
          release_id?: string | null
          status: string
          user_id: string
        }
        Update: {
          created_at?: string
          environment?: string
          id?: string
          message?: string
          project_id?: string
          release_id?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_build_logs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_checkpoints: {
        Row: {
          created_at: string
          files: NonNullable<Json>
          id: string
          is_bookmarked: boolean
          name: string
          project_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          files: NonNullable<Json>
          id?: string
          is_bookmarked?: boolean
          name?: string
          project_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          files?: NonNullable<Json>
          id?: string
          is_bookmarked?: boolean
          name?: string
          project_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_checkpoints_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_project_checkpoints_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_deployments: {
        Row: {
          created_at: string
          created_by: string | null
          deployment_url: string
          environment: string
          file_count: number
          id: string
          is_current: boolean
          project_id: string
          public_url: string
          release_id: string
          slug: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          deployment_url: string
          environment: string
          file_count?: number
          id?: string
          is_current?: boolean
          project_id: string
          public_url: string
          release_id: string
          slug: string
          status?: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deployment_url?: string
          environment?: string
          file_count?: number
          id?: string
          is_current?: boolean
          project_id?: string
          public_url?: string
          release_id?: string
          slug?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_deployments_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_domains: {
        Row: {
          created_at: string
          dns_target: string
          domain: string
          id: string
          netlify_added: boolean
          project_id: string
          slug: string
          ssl_ready: boolean
          status: string
          updated_at: string
          user_id: string
          verification_host: string
          verification_token: string
          verified_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dns_target: string
          domain: string
          id?: string
          netlify_added?: boolean
          project_id: string
          slug: string
          ssl_ready?: boolean
          status?: string
          updated_at?: string
          user_id: string
          verification_host: string
          verification_token: string
          verified_at?: string | null
        }
        Update: {
          created_at?: string
          dns_target?: string
          domain?: string
          id?: string
          netlify_added?: boolean
          project_id?: string
          slug?: string
          ssl_ready?: boolean
          status?: string
          updated_at?: string
          user_id?: string
          verification_host?: string
          verification_token?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_domains_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_env_vars: {
        Row: {
          auth_tag: string
          created_at: string
          encrypted_value: string
          id: string
          key: string
          nonce: string
          project_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth_tag: string
          created_at?: string
          encrypted_value: string
          id?: string
          key: string
          nonce: string
          project_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          auth_tag?: string
          created_at?: string
          encrypted_value?: string
          id?: string
          key?: string
          nonce?: string
          project_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_env_vars_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_file_staging: {
        Row: {
          content: string
          created_at: string
          file_path: string
          import_id: string
          project_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          file_path: string
          import_id: string
          project_id: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          file_path?: string
          import_id?: string
          project_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_file_staging_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_files: {
        Row: {
          byte_size: number | null
          content: string
          file_path: string
          project_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          byte_size?: never
          content?: string
          file_path: string
          project_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          byte_size?: never
          content?: string
          file_path?: string
          project_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_files_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_runs: {
        Row: {
          created_at: string
          error_message: string | null
          exit_code: number | null
          finished_at: string | null
          id: string
          project_id: string
          run_type: string
          started_at: string
          status: string
          summary: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message?: string | null
          exit_code?: number | null
          finished_at?: string | null
          id?: string
          project_id: string
          run_type: string
          started_at?: string
          status?: string
          summary?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          exit_code?: number | null
          finished_at?: string | null
          id?: string
          project_id?: string
          run_type?: string
          started_at?: string
          status?: string
          summary?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_runs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_staging_access: {
        Row: {
          enabled: boolean
          failed_attempts: number
          locked_until: string | null
          password_hash: string
          password_salt: string
          project_id: string
          updated_at: string
          user_id: string
          window_started_at: string | null
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          failed_attempts?: number
          locked_until?: string | null
          password_hash: string
          password_salt: string
          project_id: string
          updated_at?: string
          user_id: string
          window_started_at?: string | null
        }
        Update: {
          enabled?: boolean
          failed_attempts?: number
          locked_until?: string | null
          password_hash?: string
          password_salt?: string
          project_id?: string
          updated_at?: string
          user_id?: string
          window_started_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_staging_access_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_uptime_alerts: {
        Row: {
          acknowledged_at: string | null
          created_at: string
          event_type: string
          id: string
          message: string
          project_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          created_at?: string
          event_type: string
          id?: string
          message: string
          project_id: string
          user_id: string
        }
        Update: {
          acknowledged_at?: string | null
          created_at?: string
          event_type?: string
          id?: string
          message?: string
          project_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_uptime_alerts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_uptime_checks: {
        Row: {
          checked_at: string | null
          created_at: string
          deployment_id: string
          error_message: string | null
          id: string
          project_id: string
          request_id: number
          response_time_ms: number | null
          status: string
          status_code: number | null
          timed_out: boolean
          url: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          checked_at?: string | null
          created_at?: string
          deployment_id: string
          error_message?: string | null
          id?: string
          project_id: string
          request_id: number
          response_time_ms?: number | null
          status?: string
          status_code?: number | null
          timed_out?: boolean
          url: string
          user_id: string
        }
        Update: {
          checked_at?: string | null
          created_at?: string
          deployment_id?: string
          error_message?: string | null
          id?: string
          project_id?: string
          request_id?: number
          response_time_ms?: number | null
          status?: string
          status_code?: number | null
          timed_out?: boolean
          url?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_uptime_checks_deployment_id_fkey"
            columns: ["deployment_id"]
            isOneToOne: false
            referencedRelation: "agent_project_deployments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_project_uptime_checks_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_project_uptime_settings: {
        Row: {
          consecutive_failures: number
          consecutive_successes: number
          enabled: boolean
          failure_threshold: number
          last_alert_at: string | null
          last_checked_at: string | null
          last_state: string
          project_id: string
          recovery_threshold: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          consecutive_failures?: number
          consecutive_successes?: number
          enabled?: boolean
          failure_threshold?: number
          last_alert_at?: string | null
          last_checked_at?: string | null
          last_state?: string
          project_id: string
          recovery_threshold?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          consecutive_failures?: number
          consecutive_successes?: number
          enabled?: boolean
          failure_threshold?: number
          last_alert_at?: string | null
          last_checked_at?: string | null
          last_state?: string
          project_id?: string
          recovery_threshold?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_project_uptime_settings_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_projects: {
        Row: {
          cloud_connection_id: string | null
          created_at: string
          daytona_deployment_account: string | null
          default_branch: string
          deployment_url: string | null
          description: string
          file_revision: number
          file_storage_ready_at: string | null
          files: NonNullable<Json>
          framework: string
          github_repo: string | null
          id: string
          last_build_at: string | null
          last_build_status: string
          messages: NonNullable<Json>
          name: string
          published: boolean
          repository_url: string | null
          slug: string | null
          thumbnail_url: string | null
          updated_at: string
          user_id: string
          workspace_settings: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          cloud_connection_id?: string | null
          created_at?: string
          daytona_deployment_account?: string | null
          default_branch?: string
          deployment_url?: string | null
          description?: string
          file_revision?: number
          file_storage_ready_at?: string | null
          files?: NonNullable<Json>
          framework?: string
          github_repo?: string | null
          id?: string
          last_build_at?: string | null
          last_build_status?: string
          messages?: NonNullable<Json>
          name?: string
          published?: boolean
          repository_url?: string | null
          slug?: string | null
          thumbnail_url?: string | null
          updated_at?: string
          user_id: string
          workspace_settings?: NonNullable<Json>
        }
        Update: {
          cloud_connection_id?: string | null
          created_at?: string
          daytona_deployment_account?: string | null
          default_branch?: string
          deployment_url?: string | null
          description?: string
          file_revision?: number
          file_storage_ready_at?: string | null
          files?: NonNullable<Json>
          framework?: string
          github_repo?: string | null
          id?: string
          last_build_at?: string | null
          last_build_status?: string
          messages?: NonNullable<Json>
          name?: string
          published?: boolean
          repository_url?: string | null
          slug?: string | null
          thumbnail_url?: string | null
          updated_at?: string
          user_id?: string
          workspace_settings?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "agent_projects_cloud_connection_owner_fkey"
            columns: ["cloud_connection_id", "user_id"]
            isOneToOne: false
            referencedRelation: "user_cloud_connections"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      showcase_submissions: {
        Row: {
          category: string | null
          created_at: string
          id: string
          is_public: boolean
          pitch: string
          project_url: string
          thumbnail_url: string
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          category?: string | null
          created_at?: string
          id?: string
          is_public?: boolean
          pitch: string
          project_url: string
          thumbnail_url: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: string | null
          created_at?: string
          id?: string
          is_public?: boolean
          pitch?: string
          project_url?: string
          thumbnail_url?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        ComputedFields: never
        Relationships: []
      }
      agent_prompt_templates: {
        Row: {
          category: string
          created_at: string
          id: string
          is_favorite: boolean
          prompt: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          id?: string
          is_favorite?: boolean
          prompt: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: string
          created_at?: string
          id?: string
          is_favorite?: boolean
          prompt?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      agent_public_rpc_rate_limits: {
        Row: {
          key_hash: string
          locked_until: string | null
          request_count: number
          scope: string
          updated_at: string
          window_started_at: string
        }
        ComputedFields: never
        Insert: {
          key_hash: string
          locked_until?: string | null
          request_count?: number
          scope: string
          updated_at?: string
          window_started_at?: string
        }
        Update: {
          key_hash?: string
          locked_until?: string | null
          request_count?: number
          scope?: string
          updated_at?: string
          window_started_at?: string
        }
        Relationships: []
      }
      ai_chats: {
        Row: {
          content: string
          created_at: string
          id: string
          role: string
          thread_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string
          id?: string
          role?: string
          thread_id?: string
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          role?: string
          thread_id?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_credit_transactions: {
        Row: {
          amount: number
          balance_after: number
          created_at: string
          description: string
          id: string
          reference_id: string | null
          source: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          balance_after: number
          created_at?: string
          description?: string
          id?: string
          reference_id?: string | null
          source: string
          user_id: string
        }
        Update: {
          amount?: number
          balance_after?: number
          created_at?: string
          description?: string
          id?: string
          reference_id?: string | null
          source?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_snippets: {
        Row: {
          code: string
          created_at: string
          id: string
          language: string
          prompt: string | null
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          code?: string
          created_at?: string
          id?: string
          language?: string
          prompt?: string | null
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          language?: string
          prompt?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      auth_events: {
        Row: {
          created_at: string
          event: string
          id: string
          user_agent: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event: string
          id?: string
          user_agent?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          event?: string
          id?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "auth_events_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      community_comments: {
        Row: {
          body: string
          created_at: string
          id: string
          post_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: string
          post_id: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "community_comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "community_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "community_comments_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      community_likes: {
        Row: {
          created_at: string
          id: string
          post_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "community_likes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "community_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "community_likes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      community_posts: {
        Row: {
          body: string | null
          created_at: string
          id: string
          kind: string
          link_url: string | null
          media_url: string | null
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          link_url?: string | null
          media_url?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          kind?: string
          link_url?: string | null
          media_url?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "community_posts_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      community_stories: {
        Row: {
          caption: string | null
          created_at: string
          expires_at: string
          id: string
          media_url: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          media_url: string
          user_id: string
        }
        Update: {
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          media_url?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "community_stories_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_messages: {
        Row: {
          created_at: string
          id: string
          message: string
          read_at: string | null
          sender_email: string
          sender_name: string
          subject: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          message: string
          read_at?: string | null
          sender_email: string
          sender_name: string
          subject: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          message?: string
          read_at?: string | null
          sender_email?: string
          sender_name?: string
          subject?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contact_messages_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      content_reports: {
        Row: {
          content_id: string
          content_type: string
          created_at: string
          details: string
          id: string
          reason: string
          reporter_id: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          content_id: string
          content_type: string
          created_at?: string
          details?: string
          id?: string
          reason: string
          reporter_id: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          content_id?: string
          content_type?: string
          created_at?: string
          details?: string
          id?: string
          reason?: string
          reporter_id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: []
      }
      cpa_conversions: {
        Row: {
          admin_note: string | null
          created_at: string
          id: string
          offer_id: string | null
          provider: string
          provider_event_id: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          reward_credits: number
          status: string
          tracking_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_note?: string | null
          created_at?: string
          id?: string
          offer_id?: string | null
          provider?: string
          provider_event_id?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          reward_credits: number
          status?: string
          tracking_id: string
          user_id: string
        }
        Update: {
          admin_note?: string | null
          created_at?: string
          id?: string
          offer_id?: string | null
          provider?: string
          provider_event_id?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          reward_credits?: number
          status?: string
          tracking_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cpa_conversions_offer_id_fkey"
            columns: ["offer_id"]
            isOneToOne: false
            referencedRelation: "cpa_offers"
            referencedColumns: ["id"]
          },
        ]
      }
      cpa_offers: {
        Row: {
          category: string
          created_at: string
          description: string
          destination_url: string
          id: string
          instructions: string
          is_active: boolean
          is_featured: boolean
          provider: string
          reward_credits: number
          sort_order: number
          title: string
          tracking_parameter: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          description?: string
          destination_url: string
          id?: string
          instructions?: string
          is_active?: boolean
          is_featured?: boolean
          provider?: string
          reward_credits?: number
          sort_order?: number
          title: string
          tracking_parameter?: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          description?: string
          destination_url?: string
          id?: string
          instructions?: string
          is_active?: boolean
          is_featured?: boolean
          provider?: string
          reward_credits?: number
          sort_order?: number
          title?: string
          tracking_parameter?: string
          updated_at?: string
        }
        Relationships: []
      }
      creator_tips: {
        Row: {
          amount: number
          created_at: string
          creator_id: string
          id: string
          message: string
          sender_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          created_at?: string
          creator_id: string
          id?: string
          message?: string
          sender_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          creator_id?: string
          id?: string
          message?: string
          sender_id?: string
        }
        Relationships: []
      }
      credit_daily_streaks: {
        Row: {
          current_streak: number
          last_claim_date: string | null
          longest_streak: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          current_streak?: number
          last_claim_date?: string | null
          longest_streak?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          current_streak?: number
          last_claim_date?: string | null
          longest_streak?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      credit_debts: {
        Row: {
          amount: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      credit_referral_codes: {
        Row: {
          code: string
          created_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          user_id: string
        }
        Update: {
          code?: string
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      credit_referrals: {
        Row: {
          created_at: string
          id: string
          referral_code: string
          referred_user_id: string
          referrer_id: string
          reward_credits: number
          rewarded_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          referral_code: string
          referred_user_id: string
          referrer_id: string
          reward_credits?: number
          rewarded_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          referral_code?: string
          referred_user_id?: string
          referrer_id?: string
          reward_credits?: number
          rewarded_at?: string | null
        }
        Relationships: []
      }
      credit_topup_orders: {
        Row: {
          amount: number
          checkout_url: string | null
          created_at: string
          credits_per_unit: number
          credits_requested: number
          currency: string
          id: string
          paid_at: string | null
          payment_note: string
          payment_reference: string | null
          provider: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          stripe_checkout_session_id: string | null
          stripe_event_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          checkout_url?: string | null
          created_at?: string
          credits_per_unit: number
          credits_requested: number
          currency: string
          id?: string
          paid_at?: string | null
          payment_note?: string
          payment_reference?: string | null
          provider: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          stripe_checkout_session_id?: string | null
          stripe_event_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          checkout_url?: string | null
          created_at?: string
          credits_per_unit?: number
          credits_requested?: number
          currency?: string
          id?: string
          paid_at?: string | null
          payment_note?: string
          payment_reference?: string | null
          provider?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          stripe_checkout_session_id?: string | null
          stripe_event_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      studio_subscription_orders: {
        Row: {
          amount_rwf: number
          checkout_url: string | null
          created_at: string
          credits_granted: number
          currency: string
          flutterwave_transaction_id: string | null
          id: string
          paid_at: string | null
          plan_code: string
          status: string
          tx_ref: string
          updated_at: string
          user_id: string
        }
        Insert: {
          amount_rwf: number
          checkout_url?: string | null
          created_at?: string
          credits_granted: number
          currency?: string
          flutterwave_transaction_id?: string | null
          id?: string
          paid_at?: string | null
          plan_code: string
          status?: string
          tx_ref: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_rwf?: number
          checkout_url?: string | null
          created_at?: string
          credits_granted?: number
          currency?: string
          flutterwave_transaction_id?: string | null
          id?: string
          paid_at?: string | null
          plan_code?: string
          status?: string
          tx_ref?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      credit_topup_rates: {
        Row: {
          credits_per_unit: number
          currency: string
          id: string
          is_enabled: boolean
          max_amount: number
          min_amount: number
          payment_instructions: string
          provider: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          credits_per_unit: number
          currency: string
          id?: string
          is_enabled?: boolean
          max_amount?: number
          min_amount?: number
          payment_instructions?: string
          provider: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          credits_per_unit?: number
          currency?: string
          id?: string
          is_enabled?: boolean
          max_amount?: number
          min_amount?: number
          payment_instructions?: string
          provider?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      developer_vault_items: {
        Row: {
          created_at: string
          file_name: string
          group_id: string
          group_kind: string
          group_name: string
          id: string
          mime_type: string | null
          relative_path: string
          size_bytes: number
          storage_path: string
          uploader_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          file_name: string
          group_id: string
          group_kind: string
          group_name: string
          id?: string
          mime_type?: string | null
          relative_path: string
          size_bytes?: number
          storage_path: string
          uploader_id: string
        }
        Update: {
          created_at?: string
          file_name?: string
          group_id?: string
          group_kind?: string
          group_name?: string
          id?: string
          mime_type?: string | null
          relative_path?: string
          size_bytes?: number
          storage_path?: string
          uploader_id?: string
        }
        Relationships: []
      }
      direct_call_signals: {
        Row: {
          conversation_id: string
          created_at: string
          from_user_id: string
          id: string
          payload: NonNullable<Json>
          signal_type: string
          to_user_id: string
        }
        ComputedFields: never
        Insert: {
          conversation_id: string
          created_at?: string
          from_user_id: string
          id?: string
          payload?: NonNullable<Json>
          signal_type: string
          to_user_id: string
        }
        Update: {
          conversation_id?: string
          created_at?: string
          from_user_id?: string
          id?: string
          payload?: NonNullable<Json>
          signal_type?: string
          to_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "direct_call_signals_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "direct_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      direct_conversation_hidden: {
        Row: {
          conversation_id: string
          hidden_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          conversation_id: string
          hidden_at?: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          hidden_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "direct_conversation_hidden_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "direct_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      direct_conversation_members: {
        Row: {
          conversation_id: string
          joined_at: string
          last_read_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          conversation_id: string
          joined_at?: string
          last_read_at?: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          joined_at?: string
          last_read_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "direct_conversation_members_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "direct_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "direct_conversation_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      direct_conversations: {
        Row: {
          created_at: string
          created_by: string
          id: string
          last_message_at: string
          pair_key: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          id?: string
          last_message_at?: string
          pair_key: string
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          last_message_at?: string
          pair_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "direct_conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      direct_messages: {
        Row: {
          body: string
          conversation_id: string
          created_at: string
          edited_at: string | null
          id: string
          media_path: string | null
          sender_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string
          conversation_id: string
          created_at?: string
          edited_at?: string | null
          id?: string
          media_path?: string | null
          sender_id: string
        }
        Update: {
          body?: string
          conversation_id?: string
          created_at?: string
          edited_at?: string | null
          id?: string
          media_path?: string | null
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "direct_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "direct_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "direct_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      web_push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          expiration_time: string | null
          id: string
          p256dh: string
          updated_at: string
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          expiration_time?: string | null
          id?: string
          p256dh: string
          updated_at?: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          expiration_time?: string | null
          id?: string
          p256dh?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      files: {
        Row: {
          category: string
          created_at: string
          description: string | null
          downloads: number
          file_name: string
          id: string
          mime_type: string | null
          payout_account: string | null
          price: number
          size_bytes: number
          source_url: string | null
          storage_path: string | null
          thumbnail_url: string | null
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          description?: string | null
          downloads?: number
          file_name: string
          id?: string
          mime_type?: string | null
          payout_account?: string | null
          price?: number
          size_bytes?: number
          source_url?: string | null
          storage_path?: string | null
          thumbnail_url?: string | null
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          category?: string
          created_at?: string
          description?: string | null
          downloads?: number
          file_name?: string
          id?: string
          mime_type?: string | null
          payout_account?: string | null
          price?: number
          size_bytes?: number
          source_url?: string | null
          storage_path?: string | null
          thumbnail_url?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "files_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      invite_links: {
        Row: {
          active: boolean
          ai_credits: number
          bonus_bytes: number
          code: string
          created_at: string
          created_by: string | null
          id: string
          label: string | null
          max_uses: number
          uses: number
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          ai_credits?: number
          bonus_bytes?: number
          code: string
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string | null
          max_uses?: number
          uses?: number
        }
        Update: {
          active?: boolean
          ai_credits?: number
          bonus_bytes?: number
          code?: string
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string | null
          max_uses?: number
          uses?: number
        }
        Relationships: []
      }
      invite_redemptions: {
        Row: {
          created_at: string
          id: string
          invite_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          invite_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          invite_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "invite_redemptions_invite_id_fkey"
            columns: ["invite_id"]
            isOneToOne: false
            referencedRelation: "invite_links"
            referencedColumns: ["id"]
          },
        ]
      }
      mylead_postback_events: {
        Row: {
          country_code: string | null
          cpa_conversion_id: string | null
          created_at: string
          currency: string | null
          destination_program_id: string | null
          destination_program_name: string | null
          goal_id: string | null
          goal_name: string | null
          id: string
          lead_ip: unknown
          payout: number | null
          payout_decimal: number | null
          player_id: string
          processed_at: string
          program_id: string | null
          program_name: string | null
          raw_received_at: string
          status: string
          transaction_id: string
          updated_at: string
          virtual_amount: number
        }
        ComputedFields: never
        Insert: {
          country_code?: string | null
          cpa_conversion_id?: string | null
          created_at?: string
          currency?: string | null
          destination_program_id?: string | null
          destination_program_name?: string | null
          goal_id?: string | null
          goal_name?: string | null
          id?: string
          lead_ip?: unknown
          payout?: number | null
          payout_decimal?: number | null
          player_id: string
          processed_at?: string
          program_id?: string | null
          program_name?: string | null
          raw_received_at?: string
          status: string
          transaction_id: string
          updated_at?: string
          virtual_amount?: number
        }
        Update: {
          country_code?: string | null
          cpa_conversion_id?: string | null
          created_at?: string
          currency?: string | null
          destination_program_id?: string | null
          destination_program_name?: string | null
          goal_id?: string | null
          goal_name?: string | null
          id?: string
          lead_ip?: unknown
          payout?: number | null
          payout_decimal?: number | null
          player_id?: string
          processed_at?: string
          program_id?: string | null
          program_name?: string | null
          raw_received_at?: string
          status?: string
          transaction_id?: string
          updated_at?: string
          virtual_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "mylead_postback_events_cpa_conversion_id_fkey"
            columns: ["cpa_conversion_id"]
            isOneToOne: false
            referencedRelation: "cpa_conversions"
            referencedColumns: ["id"]
          },
        ]
      }
      offerwall_provider_events: {
        Row: {
          country_code: string | null
          created_at: string
          credited_amount: number
          debt_paid_amount: number
          event_id: string
          id: string
          offer_id: string | null
          offer_name: string | null
          provider: string
          raw_event: NonNullable<Json>
          revenue_usd: number | null
          reversed_amount: number
          reward_credits: number
          source_ip: unknown
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          country_code?: string | null
          created_at?: string
          credited_amount?: number
          debt_paid_amount?: number
          event_id: string
          id?: string
          offer_id?: string | null
          offer_name?: string | null
          provider: string
          raw_event?: NonNullable<Json>
          revenue_usd?: number | null
          reversed_amount?: number
          reward_credits: number
          source_ip?: unknown
          status: string
          updated_at?: string
          user_id: string
        }
        Update: {
          country_code?: string | null
          created_at?: string
          credited_amount?: number
          debt_paid_amount?: number
          event_id?: string
          id?: string
          offer_id?: string | null
          offer_name?: string | null
          provider?: string
          raw_event?: NonNullable<Json>
          revenue_usd?: number | null
          reversed_amount?: number
          reward_credits?: number
          source_ip?: unknown
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      personal_vault_files: {
        Row: {
          created_at: string
          entry_type: string
          file_name: string
          file_url: string | null
          id: string
          mime_type: string | null
          size_bytes: number
          storage_path: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          entry_type?: string
          file_name: string
          file_url?: string | null
          id?: string
          mime_type?: string | null
          size_bytes?: number
          storage_path?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          entry_type?: string
          file_name?: string
          file_url?: string | null
          id?: string
          mime_type?: string | null
          size_bytes?: number
          storage_path?: string | null
          user_id?: string
        }
        Relationships: []
      }
      platform_storage_objects: {
        Row: {
          category: string
          created_at: string
          drive_file_id: string | null
          fallback_bucket: string | null
          fallback_path: string | null
          id: string
          mime_type: string
          object_path: string
          owner_user_id: string | null
          project_id: string | null
          sha256: string | null
          size_bytes: number
          storage_class: string
          sync_status: string
          updated_at: string
          upload_session_url: string | null
          visibility: string
        }
        ComputedFields: never
        Insert: {
          category: string
          created_at?: string
          drive_file_id?: string | null
          fallback_bucket?: string | null
          fallback_path?: string | null
          id?: string
          mime_type?: string
          object_path: string
          owner_user_id?: string | null
          project_id?: string | null
          sha256?: string | null
          size_bytes?: number
          storage_class: string
          sync_status?: string
          updated_at?: string
          upload_session_url?: string | null
          visibility?: string
        }
        Update: {
          category?: string
          created_at?: string
          drive_file_id?: string | null
          fallback_bucket?: string | null
          fallback_path?: string | null
          id?: string
          mime_type?: string
          object_path?: string
          owner_user_id?: string | null
          project_id?: string | null
          sha256?: string | null
          size_bytes?: number
          storage_class?: string
          sync_status?: string
          updated_at?: string
          upload_session_url?: string | null
          visibility?: string
        }
        Relationships: []
      }
      plugin_audit_logs: {
        Row: {
          action: string
          connection_id: string | null
          created_at: string
          details: NonNullable<Json>
          id: number
          provider: string
          resource: string | null
          success: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          connection_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: never
          provider: string
          resource?: string | null
          success?: boolean
          user_id: string
        }
        Update: {
          action?: string
          connection_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          id?: never
          provider?: string
          resource?: string | null
          success?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "plugin_audit_logs_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "user_plugin_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          ai_credits: number
          ai_subscribed: boolean
          ai_subscription_expires_at: string | null
          ai_plan: string
          avatar_url: string | null
          bio: string | null
          bonus_bytes: number
          created_at: string
          display_name: string | null
          id: string
          is_subscribed: boolean
          storage_quota_bytes: number
          theme: string
          updated_at: string
          username: string
        }
        ComputedFields: never
        Insert: {
          ai_credits?: number
          ai_subscribed?: boolean
          ai_subscription_expires_at?: string | null
          avatar_url?: string | null
          bio?: string | null
          bonus_bytes?: number
          created_at?: string
          display_name?: string | null
          id: string
          is_subscribed?: boolean
          storage_quota_bytes?: number
          theme?: string
          updated_at?: string
          username: string
        }
        Update: {
          ai_credits?: number
          ai_subscribed?: boolean
          ai_subscription_expires_at?: string | null
          avatar_url?: string | null
          bio?: string | null
          bonus_bytes?: number
          created_at?: string
          display_name?: string | null
          id?: string
          is_subscribed?: boolean
          storage_quota_bytes?: number
          theme?: string
          updated_at?: string
          username?: string
        }
        Relationships: []
      }
      project_github_webhooks: {
        Row: {
          auth_tag: string
          created_at: string
          encrypted_value: string
          last_delivery_at: string | null
          last_delivery_id: string | null
          last_error: string | null
          last_status: string | null
          nonce: string
          project_id: string
          repo_name: string
          repo_owner: string
          updated_at: string
          user_id: string
          webhook_id: number
        }
        ComputedFields: never
        Insert: {
          auth_tag: string
          created_at?: string
          encrypted_value: string
          last_delivery_at?: string | null
          last_delivery_id?: string | null
          last_error?: string | null
          last_status?: string | null
          nonce: string
          project_id: string
          repo_name: string
          repo_owner: string
          updated_at?: string
          user_id: string
          webhook_id: number
        }
        Update: {
          auth_tag?: string
          created_at?: string
          encrypted_value?: string
          last_delivery_at?: string | null
          last_delivery_id?: string | null
          last_error?: string | null
          last_status?: string | null
          nonce?: string
          project_id?: string
          repo_name?: string
          repo_owner?: string
          updated_at?: string
          user_id?: string
          webhook_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "project_github_webhooks_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "project_repos"
            referencedColumns: ["project_id"]
          },
        ]
      }
      project_repos: {
        Row: {
          active_branch: string
          auto_sync_enabled: boolean
          default_branch: string
          last_synced_file_revision: number | null
          last_synced_sha: string | null
          linked_at: string
          project_id: string
          repo_name: string
          repo_owner: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active_branch?: string
          auto_sync_enabled?: boolean
          default_branch?: string
          last_synced_file_revision?: number | null
          last_synced_sha?: string | null
          linked_at?: string
          project_id: string
          repo_name: string
          repo_owner: string
          updated_at?: string
          user_id: string
        }
        Update: {
          active_branch?: string
          auto_sync_enabled?: boolean
          default_branch?: string
          last_synced_file_revision?: number | null
          last_synced_sha?: string | null
          linked_at?: string
          project_id?: string
          repo_name?: string
          repo_owner?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_repos_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_requests: {
        Row: {
          admin_note: string | null
          contact: string | null
          created_at: string
          id: string
          reviewed_at: string | null
          reviewed_by: string | null
          skills: string | null
          status: string
          summary: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          admin_note?: string | null
          contact?: string | null
          created_at?: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          skills?: string | null
          status?: string
          summary: string
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          admin_note?: string | null
          contact?: string | null
          created_at?: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          skills?: string | null
          status?: string
          summary?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_requests_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      project_supabase_links: {
        Row: {
          linked_at: string
          plugin_connection_id: string
          project_id: string
          project_url: string
          supabase_project_name: string
          supabase_project_ref: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          linked_at?: string
          plugin_connection_id: string
          project_id: string
          project_url: string
          supabase_project_name: string
          supabase_project_ref: string
          updated_at?: string
          user_id: string
        }
        Update: {
          linked_at?: string
          plugin_connection_id?: string
          project_id?: string
          project_url?: string
          supabase_project_name?: string
          supabase_project_ref?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_supabase_links_plugin_connection_id_fkey"
            columns: ["plugin_connection_id"]
            isOneToOne: false
            referencedRelation: "user_plugin_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_supabase_links_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      project_vercel_links: {
        Row: {
          connection_id: string
          last_deployed_at: string | null
          last_deployment_id: string | null
          production_url: string | null
          project_id: string
          team_id: string | null
          updated_at: string
          user_id: string
          vercel_project_id: string | null
          vercel_project_name: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          last_deployed_at?: string | null
          last_deployment_id?: string | null
          production_url?: string | null
          project_id: string
          team_id?: string | null
          updated_at?: string
          user_id: string
          vercel_project_id?: string | null
          vercel_project_name: string
        }
        Update: {
          connection_id?: string
          last_deployed_at?: string | null
          last_deployment_id?: string | null
          production_url?: string | null
          project_id?: string
          team_id?: string | null
          updated_at?: string
          user_id?: string
          vercel_project_id?: string | null
          vercel_project_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_vercel_links_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "user_plugin_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_vercel_links_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "agent_projects"
            referencedColumns: ["id"]
          },
        ]
      }
      "public.community_posts": {
        Row: {
          created_at: string
          id: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: number
        }
        Update: {
          created_at?: string
          id?: number
        }
        Relationships: []
      }
      site_settings: {
        Row: {
          ad_settings: NonNullable<Json>
          ai_free_credits: number
          ai_subscription_credits: number
          ai_subscription_price: number
          error_dialog_enabled: boolean
          id: number
          instagram_url: string
          logo_url: string | null
          owner_email: string
          payout_account: string | null
          site_branding_settings: NonNullable<Json>
          site_name: string
          subscription_price: number
          subscription_quota_bytes: number
          tagline: string
          updated_at: string
          youtube_url: string
        }
        ComputedFields: never
        Insert: {
          ad_settings?: NonNullable<Json>
          ai_free_credits?: number
          ai_subscription_credits?: number
          ai_subscription_price?: number
          error_dialog_enabled?: boolean
          id?: number
          instagram_url?: string
          logo_url?: string | null
          owner_email?: string
          payout_account?: string | null
          site_branding_settings?: NonNullable<Json>
          site_name?: string
          subscription_price?: number
          subscription_quota_bytes?: number
          tagline?: string
          updated_at?: string
          youtube_url?: string
        }
        Update: {
          ad_settings?: NonNullable<Json>
          ai_free_credits?: number
          ai_subscription_credits?: number
          ai_subscription_price?: number
          error_dialog_enabled?: boolean
          id?: number
          instagram_url?: string
          logo_url?: string | null
          owner_email?: string
          payout_account?: string | null
          site_branding_settings?: NonNullable<Json>
          site_name?: string
          subscription_price?: number
          subscription_quota_bytes?: number
          tagline?: string
          updated_at?: string
          youtube_url?: string
        }
        Relationships: []
      }
      software_requests: {
        Row: {
          admin_note: string | null
          budget: string | null
          business_name: string | null
          contact_method: string | null
          created_at: string
          description: string
          email: string
          full_name: string
          id: string
          project_type: string
          status: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          admin_note?: string | null
          budget?: string | null
          business_name?: string | null
          contact_method?: string | null
          created_at?: string
          description: string
          email: string
          full_name: string
          id?: string
          project_type: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          admin_note?: string | null
          budget?: string | null
          business_name?: string | null
          contact_method?: string | null
          created_at?: string
          description?: string
          email?: string
          full_name?: string
          id?: string
          project_type?: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: []
      }
      subscription_requests: {
        Row: {
          amount: number
          created_at: string
          id: string
          kind: string
          method: string
          note: string | null
          reference: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          created_at?: string
          id?: string
          kind?: string
          method?: string
          note?: string | null
          reference: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          id?: string
          kind?: string
          method?: string
          note?: string | null
          reference?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_requests_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      team_contacts: {
        Row: {
          created_at: string
          email: string | null
          id: string
          link: string | null
          name: string
          phone: string | null
          role: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          id?: string
          link?: string | null
          name: string
          phone?: string | null
          role?: string
          sort_order?: number
        }
        Update: {
          created_at?: string
          email?: string | null
          id?: string
          link?: string | null
          name?: string
          phone?: string | null
          role?: string
          sort_order?: number
        }
        Relationships: []
      }
      user_ai_provider_credentials: {
        Row: {
          base_url: string | null
          model: string
          provider: string
          secret_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          base_url?: string | null
          model: string
          provider: string
          secret_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          base_url?: string | null
          model?: string
          provider?: string
          secret_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_cloud_connections: {
        Row: {
          created_at: string
          display_name: string
          id: string
          project_ref: string
          project_url: string
          provider: string
          publishable_key: string
          secret_id: string | null
          status: string
          tested_at: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name: string
          id?: string
          project_ref: string
          project_url: string
          provider?: string
          publishable_key: string
          secret_id?: string | null
          status?: string
          tested_at?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          display_name?: string
          id?: string
          project_ref?: string
          project_url?: string
          provider?: string
          publishable_key?: string
          secret_id?: string | null
          status?: string
          tested_at?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_credit_balances: {
        Row: {
          ai_credits: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          ai_credits?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          ai_credits?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_plugin_connections: {
        Row: {
          connected_at: string
          created_at: string
          display_name: string
          id: string
          last_used_at: string | null
          provider: string
          provider_account_id: string | null
          provider_avatar_url: string | null
          provider_username: string | null
          scopes: string[]
          secret_id: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          connected_at?: string
          created_at?: string
          display_name: string
          id?: string
          last_used_at?: string | null
          provider: string
          provider_account_id?: string | null
          provider_avatar_url?: string | null
          provider_username?: string | null
          scopes?: string[]
          secret_id?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          connected_at?: string
          created_at?: string
          display_name?: string
          id?: string
          last_used_at?: string | null
          provider?: string
          provider_account_id?: string | null
          provider_avatar_url?: string | null
          provider_username?: string | null
          scopes?: string[]
          secret_id?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_plugin_permissions: {
        Row: {
          actions: string[]
          connection_id: string
          id: string
          project_id: string | null
          require_approval_for: string[]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actions?: string[]
          connection_id: string
          id?: string
          project_id?: string | null
          require_approval_for?: string[]
          updated_at?: string
          user_id: string
        }
        Update: {
          actions?: string[]
          connection_id?: string
          id?: string
          project_id?: string | null
          require_approval_for?: string[]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_plugin_permissions_connection_owner_fkey"
            columns: ["connection_id", "user_id"]
            isOneToOne: false
            referencedRelation: "user_plugin_connections"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      video_view_events: {
        Row: {
          created_at: string
          video_id: string
          viewed_on: string
          viewer_key: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          video_id: string
          viewed_on?: string
          viewer_key: string
        }
        Update: {
          created_at?: string
          video_id?: string
          viewed_on?: string
          viewer_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_view_events_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      videos: {
        Row: {
          category: string
          created_at: string
          description: string | null
          enable_code_workspace: boolean
          id: string
          player_alignment: string
          thumbnail_url: string | null
          title: string
          updated_at: string
          user_id: string
          views: number
          youtube_id: string
          youtube_url: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          description?: string | null
          enable_code_workspace?: boolean
          id?: string
          player_alignment?: string
          thumbnail_url?: string | null
          title: string
          updated_at?: string
          user_id: string
          views?: number
          youtube_id: string
          youtube_url: string
        }
        Update: {
          category?: string
          created_at?: string
          description?: string | null
          enable_code_workspace?: boolean
          id?: string
          player_alignment?: string
          thumbnail_url?: string | null
          title?: string
          updated_at?: string
          user_id?: string
          views?: number
          youtube_id?: string
          youtube_url?: string
        }
        Relationships: [
          {
            foreignKeyName: "videos_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_groups: {
        Row: {
          category: string
          created_at: string
          created_by: string
          description: string | null
          id: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          created_by: string
          description?: string | null
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          category?: string
          created_at?: string
          created_by?: string
          description?: string | null
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      workspace_messages: {
        Row: {
          body: string
          created_at: string
          group_id: string
          id: string
          media_mime_type: string | null
          media_path: string | null
          media_size_bytes: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          group_id: string
          id?: string
          media_mime_type?: string | null
          media_path?: string | null
          media_size_bytes?: number
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          group_id?: string
          id?: string
          media_mime_type?: string | null
          media_path?: string | null
          media_size_bytes?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_messages_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "workspace_groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_messages_profile_fk"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_roles: {
        Row: {
          assigned_by: string | null
          created_at: string
          id: string
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          role?: string
          user_id: string
        }
        Update: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      public_agent_projects: {
        Row: {
          id: string
          slug: string
          name: string
          description: string | null
          framework: string | null
          published: boolean
          deployment_url: string | null
          thumbnail_url: string | null
          created_at: string
          updated_at: string
        }
        Relationships: []
      },
      public_profiles: {
        Row: {
          id: string
          username: string | null
          display_name: string | null
          avatar_url: string | null
          bio: string | null
          created_at: string
        }
        Relationships: []
      },
      public_files: {
        Row: {
          id: string
          user_id: string
          title: string
          description: string | null
          storage_path: string | null
          file_name: string
          mime_type: string | null
          size_bytes: number
          category: string
          price: number
          downloads: number
          created_at: string
          updated_at: string
          source_url: string | null
          thumbnail_url: string | null
          profiles: Json | null
        }
        Relationships: []
      },
      public_site_settings: {
        Row: {
          id: number
          site_name: string
          tagline: string
          logo_url: string | null
          owner_email: string
          youtube_url: string
          instagram_url: string
          subscription_price: number
          subscription_quota_bytes: number
          ai_subscription_price: number
          ai_subscription_credits: number
          ai_free_credits: number
          payout_account: string | null
          site_branding_settings: Json
          error_dialog_enabled: boolean
        }
        Relationships: []
      }
    }
    Functions: {
      count_unread_conversations: { Args: { p_active_conversation_id?: string | null }; Returns: number }
      create_studio_subscription_order: { Args: { p_plan_code: string }; Returns: Json }
      complete_flutterwave_studio_subscription: {
        Args: { p_amount: number; p_currency: string; p_order_id: string; p_transaction_id: string; p_tx_ref: string }
        Returns: Json
      }
      acknowledge_agent_project_uptime_alert: {
        Args: { p_alert_id: string }
        Returns: boolean
      }
      admin_api_usage_summary: {
        Args: { p_since?: string }
        Returns: {
          average_duration_ms: number
          endpoint: string
          error_count: number
          last_seen: string
          method: string
          request_count: number
          service: string
        }[]
      }
      admin_review_cpa_conversion: {
        Args: { p_approve: boolean; p_conversion_id: string; p_note?: string }
        Returns: number
      }
      admin_review_credit_topup: {
        Args: { p_approve: boolean; p_note?: string; p_order_id: string }
        Returns: Json
      }
      admin_review_subscription_request: {
        Args: { p_approve: boolean; p_request_id: string }
        Returns: undefined
      }
      begin_agent_project_file_staging: {
        Args: { p_project_id: string }
        Returns: number
      }
      can_use_guest_ai_credit: { Args: { p_ip_hash: string }; Returns: boolean }
      claim_daily_credit_streak: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      claim_eligible_referral_bonus: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      claim_free_ai_credits: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      complete_stripe_credit_topup: {
        Args: {
          p_checkout_session_id: string
          p_event_id: string
          p_order_id: string
        }
        Returns: Json
      }
      consume_agent_public_rpc_limit: {
        Args: {
          p_key_hash: string
          p_lock_seconds?: number
          p_max_requests: number
          p_scope: string
          p_window_seconds: number
        }
        Returns: boolean
      }
      consume_ai_credit: { Args: Record<PropertyKey, never>; Returns: number }
      consume_ai_credits: {
        Args: { p_amount: number; p_description?: string }
        Returns: number
      }
      consume_guest_ai_credit: { Args: { p_ip_hash: string }; Returns: boolean }
      create_credit_topup_order: {
        Args: {
          p_amount: number
          p_currency: string
          p_payment_note?: string
          p_payment_reference?: string
          p_provider: string
        }
        Returns: Json
      }
      delete_user_ai_provider_credential: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      delete_user_plugin_connection: {
        Args: { p_connection_id: string; p_user_id: string }
        Returns: boolean
      }
      delete_user_supabase_connection: {
        Args: { p_connection_id: string }
        Returns: boolean
      }
      dispatch_agent_project_uptime_checks: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      finalize_agent_project_file_staging:
        | {
            Args: { p_import_id: string; p_project_id: string }
            Returns: number
          }
        | {
            Args: {
              p_import_id: string
              p_project_id: string
              p_revision: number
            }
            Returns: number
          }
      finalize_agent_project_workspace_sync: {
        Args: {
          p_import_id: string
          p_project_id: string
          p_replace_assets?: boolean
          p_revision: number
        }
        Returns: number
      }
      finalize_agent_project_workspace_staging: {
        Args: { p_import_id: string; p_project_id: string }
        Returns: Json
      }
      get_agent_project_owner: { Args: { p_project_id: string }; Returns: string }
      admin_get_storage_overview: { Args: Record<PropertyKey, never>; Returns: Json }
      get_my_credit_referral_code: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_user_ai_provider_credential: {
        Args: { p_user_id: string }
        Returns: {
          api_key: string
          base_url: string
          model: string
          provider: string
        }[]
      }
      get_user_ai_provider_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          model: string
          provider: string
          updated_at: string
        }[]
      }
      get_user_plugin_connection_secret: {
        Args: { p_connection_id: string; p_user_id: string }
        Returns: Json
      }
      update_user_plugin_connection_token_payload: {
        Args: { p_connection_id: string; p_user_id: string; p_token_payload: Json }
        Returns: boolean
      }
      get_user_plugin_oauth_secret: {
        Args: { p_provider: string; p_user_id: string }
        Returns: Json
      }
      get_user_supabase_connection_secret: {
        Args: { p_connection_id: string; p_user_id: string }
        Returns: Json
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_workspace_member: { Args: { _user_id: string }; Returns: boolean }
      process_agent_project_uptime_responses: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      process_cpa_grip_conversion: {
        Args: { p_provider_event_id?: string; p_tracking_id: string }
        Returns: Json
      }
      process_mylead_offerwall_postback: {
        Args: {
          p_country_code?: string
          p_currency?: string
          p_destination_program_id?: string
          p_destination_program_name?: string
          p_goal_id?: string
          p_goal_name?: string
          p_lead_ip?: unknown
          p_payout?: number
          p_payout_decimal?: number
          p_player_id: string
          p_program_id?: string
          p_program_name?: string
          p_status: string
          p_transaction_id: string
          p_virtual_amount: number
        }
        Returns: Json
      }
      process_offerwall_provider_event: {
        Args: {
          p_country_code?: string
          p_event_id: string
          p_offer_id?: string
          p_offer_name?: string
          p_provider: string
          p_raw_event?: Json
          p_revenue_usd?: number
          p_reward_credits: number
          p_source_ip?: unknown
          p_status: string
          p_user_id: string
        }
        Returns: Json
      }
      record_agent_project_deployment: {
        Args: {
          p_deployment_url: string
          p_environment: string
          p_file_count: number
          p_project_id: string
          p_public_url: string
          p_release_id: string
          p_slug: string
        }
        Returns: string
      }
      record_public_project_event: {
        Args: { p_event_type: string; p_route_path?: string; p_slug: string }
        Returns: Json
      }
      record_video_view: { Args: { p_video_id: string }; Returns: undefined }
      redeem_invite: { Args: { _code: string }; Returns: Json }
      replace_agent_project_files: {
        Args: { p_files: Json; p_project_id: string }
        Returns: number
      }
      rollback_agent_project_deployment: {
        Args: { p_deployment_id: string; p_project_id: string }
        Returns: Json
      }
      save_user_ai_provider_credential: {
        Args: {
          p_api_key: string
          p_base_url: string
          p_model: string
          p_provider: string
        }
        Returns: Json
      }
      save_user_supabase_connection: {
        Args: {
          p_display_name: string
          p_project_ref: string
          p_project_url: string
          p_publishable_key: string
          p_secret_key?: string
        }
        Returns: Json
      }
      set_agent_project_staging_password: {
        Args: { p_password: string; p_project_id: string }
        Returns: Json
      }
      set_agent_project_uptime_settings: {
        Args: {
          p_enabled: boolean
          p_failure_threshold?: number
          p_project_id: string
          p_recovery_threshold?: number
        }
        Returns: Json
      }
      start_cpa_offer: {
        Args: { p_offer_id: string }
        Returns: {
          destination_url: string
          tracking_id: string
          tracking_parameter: string
        }[]
      }
      store_plugin_oauth_connection: {
        Args: {
          p_display_name: string
          p_provider: string
          p_provider_account_id: string
          p_provider_username: string
          p_scopes: string[]
          p_token_payload: Json
          p_user_id: string
        }
        Returns: string
      }
      tip_creator_by_username: {
        Args: { p_amount: number; p_message?: string; p_username: string }
        Returns: Json
      }
      verify_agent_project_staging_password: {
        Args: { p_password: string; p_slug: string }
        Returns: Json
      }
      verify_agent_project_staging_password_server: {
        Args: {
          p_legacy_verified?: boolean
          p_password: string
          p_slug: string
        }
        Returns: Json
      }
    }
    Enums: {
      app_role: "admin" | "developer" | "member" | "creator"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "developer", "member", "creator"],
    },
  },
} as const
