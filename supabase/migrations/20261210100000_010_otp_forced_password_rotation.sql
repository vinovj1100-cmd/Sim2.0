-- Let an operator who has verified a one-time login challenge complete a
-- mandatory forced rotation without a password they never entered. This still
-- requires a live, tenant-scoped server session and the persisted forced-rotation
-- flag; ordinary self-service rotations continue to require the current password.
CREATE OR REPLACE FUNCTION public.wms_rotate_operator_password(
  p_session_token TEXT,
  p_tenant_code TEXT,
  p_target_username TEXT,
  p_new_password TEXT,
  p_current_password TEXT DEFAULT NULL,
  p_device_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $$
DECLARE
  v_ctx RECORD;
  v_target RECORD;
  v_strength JSONB;
  v_self BOOLEAN;
  v_revoked INTEGER := 0;
BEGIN
  SELECT * INTO v_ctx FROM public.wms_assert_context(p_tenant_code, NULL, p_session_token, NULL);

  SELECT id, username, password_hash, role, is_active, must_change_password INTO v_target
  FROM public.wms_users
  WHERE tenant_id = v_ctx.tenant_id AND LOWER(username) = LOWER(TRIM(COALESCE(p_target_username, '')))
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'USER_NOT_FOUND', 'error', 'Operator not found: ' || p_target_username);
  END IF;

  v_self := (v_ctx.user_id IS NOT NULL AND v_ctx.user_id = v_target.id);

  IF NOT v_self THEN
    IF v_ctx.user_role NOT IN ('admin', 'supervisor') THEN
      RETURN jsonb_build_object('ok', false, 'code', 'PERMISSION_DENIED', 'error', 'Only the account owner, a supervisor or an admin may rotate this password');
    END IF;
  ELSE
    -- OTP-only users cannot supply a current password. Allow that only while
    -- the database still requires this authenticated account to rotate.
    IF p_current_password IS NULL THEN
      IF NOT COALESCE(v_target.must_change_password, FALSE) THEN
        INSERT INTO public.wms_audit_logs (tenant_id, warehouse_id, actor_user_id, operator_name, action, entity_type, entity_id, device_id, details)
        VALUES (v_ctx.tenant_id, NULL, v_target.id, v_target.username, 'PASSWORD_ROTATION_FAILED', 'wms_users', v_target.id::text, p_device_id,
                'Passwordless rotation refused because no forced rotation is pending');
        RETURN jsonb_build_object('ok', false, 'code', 'CURRENT_PASSWORD_REQUIRED', 'error', 'Current password is required');
      END IF;
    ELSIF v_target.password_hash <> crypt(p_current_password, v_target.password_hash) THEN
      INSERT INTO public.wms_audit_logs (tenant_id, warehouse_id, actor_user_id, operator_name, action, entity_type, entity_id, device_id, details)
      VALUES (v_ctx.tenant_id, NULL, v_target.id, v_target.username, 'PASSWORD_ROTATION_FAILED', 'wms_users', v_target.id::text, p_device_id,
              'Current password did not verify during rotation');
      RETURN jsonb_build_object('ok', false, 'code', 'CURRENT_PASSWORD_INVALID', 'error', 'Current password is incorrect');
    END IF;
  END IF;

  SELECT * INTO v_strength FROM public.wms_validate_password_strength(p_new_password, v_target.username);
  IF NOT COALESCE((v_strength->>'ok')::boolean, FALSE) THEN
    RETURN jsonb_build_object('ok', false, 'code', v_strength->>'code', 'error', v_strength->>'error');
  END IF;

  UPDATE public.wms_users
  SET password_hash = crypt(p_new_password, gen_salt('bf', 12)),
      must_change_password = FALSE,
      password_changed_at = NOW(),
      failed_login_attempts = 0,
      locked_until = NULL,
      updated_at = NOW()
  WHERE id = v_target.id;

  UPDATE public.wms_user_sessions
  SET revoked_at = NOW()
  WHERE user_id = v_target.id AND revoked_at IS NULL
    AND (p_device_id IS NULL OR device_id IS DISTINCT FROM p_device_id);
  GET DIAGNOSTICS v_revoked = ROW_COUNT;

  INSERT INTO public.wms_audit_logs (tenant_id, warehouse_id, actor_user_id, operator_name, action, entity_type, entity_id, device_id, details)
  VALUES (v_ctx.tenant_id, NULL, v_ctx.user_id, COALESCE(v_ctx.username, 'system'), 'PASSWORD_ROTATED', 'wms_users', v_target.id::text, p_device_id,
          CASE
            WHEN v_self AND p_current_password IS NULL THEN 'OTP-verified forced password rotation'
            WHEN v_self THEN 'Self-service password rotation'
            ELSE 'Assisted reset by ' || COALESCE(v_ctx.username, 'admin')
          END || '; revoked ' || v_revoked || ' other session(s)');

  RETURN jsonb_build_object('ok', true, 'username', v_target.username, 'revoked_sessions', v_revoked, 'must_change_password', false);
END;
$$;

GRANT EXECUTE ON FUNCTION public.wms_rotate_operator_password(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
