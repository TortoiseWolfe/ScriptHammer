/**
 * Edge Functions import supabase-js by URL, which is Deno's way. A unit test
 * that imports one needs this type-check to know what that URL provides.
 */
declare module 'https://esm.sh/@supabase/supabase-js@2' {
  export { createClient } from '@supabase/supabase-js';
}
