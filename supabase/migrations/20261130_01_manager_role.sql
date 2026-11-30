-- Adds the `manager` role: the app treats a manager as a super admin (every
-- university, imports, user management) except audit logs, which stay
-- super-admin only (the audit_logs RLS policy already checks 'super_admin').
-- Widens the role checks only; no data changes.
begin;

alter table public.profiles drop constraint if exists profiles_role_allowed_check;
alter table public.profiles drop constraint if exists profiles_role_scope_check;
alter table public.profiles
  add constraint profiles_role_allowed_check
  check (role in ('super_admin', 'developer', 'manager', 'campus_manager', 'mentor', 'student'));
alter table public.profiles
  add constraint profiles_role_scope_check
  check (
    (role in ('super_admin', 'developer', 'manager') and university_id is null and student_id is null) or
    (role in ('campus_manager', 'mentor') and university_id is not null and student_id is null) or
    (role = 'student' and student_id is not null)
  );

alter table public.user_invitations drop constraint if exists user_invitations_role_allowed_check;
alter table public.user_invitations drop constraint if exists user_invitations_role_scope_check;
alter table public.user_invitations
  add constraint user_invitations_role_allowed_check
  check (role in ('super_admin', 'developer', 'manager', 'campus_manager', 'mentor', 'student'));
alter table public.user_invitations
  add constraint user_invitations_role_scope_check
  check (
    (role in ('super_admin', 'developer', 'manager') and university_id is null and student_id is null) or
    (role in ('campus_manager', 'mentor') and university_id is not null and student_id is null) or
    (role = 'student' and student_id is not null)
  );

commit;
