-- Open sign-up (decisions 0045 and 0048, ACC-8): anyone with an email can
-- make an account. The door that refused emails nobody invited goes; abuse is
-- held back by the captcha and rate limits in Supabase Auth instead.
--
-- Invites stay, as a way to link friends (ACC-9): when an invited email signs
-- up, use_invite still marks the invite used and links the new member with
-- whoever invited them. Only the refusal is removed.

drop trigger if exists require_invite on auth.users;
drop function if exists public.require_invite();
