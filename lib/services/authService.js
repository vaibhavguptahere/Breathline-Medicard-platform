import User from '../../models/User.js';
import { hashPassword, verifyPassword, generateToken } from '../auth.js';
import {
  ALLOWED_SELF_REGISTER_ROLES,
  isValidEmail,
  normalizeEmail,
  validatePassword,
  sanitizeString,
  isValidObjectId,
} from '../validation.js';
import {
  ValidationError,
  AuthenticationError,
  ConflictError,
  AuthorizationError,
} from '../errors.js';
import { recordAuditEvent } from './auditService.js';

export function formatPublicUser(user) {
  return {
    id: user._id,
    email: user.email,
    role: user.role,
    profile: user.profile,
    isActive: user.isActive,
    createdAt: user.createdAt,
    lastLogin: user.lastLogin,
  };
}

export async function loginUser({ email, password }, request = null) {
  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail) || typeof password !== 'string' || !password) {
    throw new ValidationError('Valid email and password are required');
  }

  const user = await User.findOne({ email: normalizedEmail });
  if (!user) {
    await recordAuditEvent({
      action: 'AUTH_LOGIN_FAILURE',
      actorRole: 'anonymous',
      targetType: 'user',
      description: 'Failed login attempt for unknown email',
      details: { reason: 'user_not_found' },
      severity: 'medium',
      status: 'failure',
      request,
    });
    throw new AuthenticationError('Invalid email or password');
  }

  if (!user.isActive) {
    await recordAuditEvent({
      action: 'AUTH_LOGIN_FAILURE',
      actorId: user._id,
      actorRole: user.role,
      targetType: 'user',
      targetId: user._id,
      description: 'Failed login attempt on deactivated account',
      details: { reason: 'account_inactive' },
      severity: 'medium',
      status: 'failure',
      request,
    });
    throw new AuthenticationError('Account is deactivated');
  }

  const isValidPassword = await verifyPassword(password, user.password);
  if (!isValidPassword) {
    await recordAuditEvent({
      action: 'AUTH_LOGIN_FAILURE',
      actorId: user._id,
      actorRole: user.role,
      targetType: 'user',
      targetId: user._id,
      description: 'Failed login attempt due to invalid password',
      details: { reason: 'invalid_password' },
      severity: 'medium',
      status: 'failure',
      request,
    });
    throw new AuthenticationError('Invalid email or password');
  }

  user.lastLogin = new Date();
  await user.save();

  const token = generateToken({ userId: String(user._id), role: user.role });

  await recordAuditEvent({
    action: 'AUTH_LOGIN_SUCCESS',
    actorId: user._id,
    actorRole: user.role,
    targetType: 'user',
    targetId: user._id,
    description: 'User logged in successfully',
    severity: 'low',
    status: 'success',
    request,
  });

  return {
    token,
    user: formatPublicUser(user),
  };
}

export async function registerUser(payload, request = null) {
  const email = normalizeEmail(payload?.email);
  const { password, role } = payload || {};

  if (!isValidEmail(email)) {
    throw new ValidationError('A valid email address is required');
  }

  const passwordCheck = validatePassword(password);
  if (!passwordCheck.valid) {
    throw new ValidationError(passwordCheck.error);
  }

  // Explicitly block self-registration for privileged roles (e.g., admin)
  if (!role || !ALLOWED_SELF_REGISTER_ROLES.includes(role)) {
    throw new AuthorizationError(
      `Invalid account role. Allowed roles: ${ALLOWED_SELF_REGISTER_ROLES.join(', ')}`
    );
  }

  const firstName = sanitizeString(payload.firstName, { maxLength: 100 });
  const lastName = sanitizeString(payload.lastName, { maxLength: 100 });
  const phone = sanitizeString(payload.phone, { maxLength: 30 });

  if (!firstName || !lastName) {
    throw new ValidationError('First name and last name are required');
  }

  const existingUser = await User.findOne({ email });
  if (existingUser) {
    throw new ConflictError('User already exists with this email');
  }

  const hashedPassword = await hashPassword(password);

  const profile = {
    firstName,
    lastName,
    phone,
  };

  if (role === 'doctor') {
    profile.licenseNumber = sanitizeString(payload.licenseNumber, { maxLength: 60 });
    profile.specialization = sanitizeString(payload.specialization, { maxLength: 100 });
    profile.hospital = sanitizeString(payload.hospital, { maxLength: 150 });
    if (payload.hospitalId) {
      if (!isValidObjectId(String(payload.hospitalId))) {
        throw new ValidationError('Invalid hospitalId format');
      }
      profile.hospitalId = payload.hospitalId;
    }
    profile.verified = false;
  } else if (role === 'emergency') {
    profile.badgeNumber = sanitizeString(payload.badgeNumber, { maxLength: 60 });
    profile.department = sanitizeString(payload.department, { maxLength: 100 });
    profile.verified = false;
  }

  const user = new User({
    email,
    password: hashedPassword,
    role,
    profile,
  });

  await user.save();

  const token = generateToken({ userId: String(user._id), role: user.role });

  await recordAuditEvent({
    action: 'AUTH_REGISTER',
    actorId: user._id,
    actorRole: user.role,
    targetType: 'user',
    targetId: user._id,
    description: `New ${user.role} account registered`,
    severity: 'low',
    status: 'success',
    request,
  });

  return {
    token,
    user: formatPublicUser(user),
  };
}

export async function changeUserPassword(user, { currentPassword, newPassword }, request = null) {
  if (!currentPassword || !newPassword) {
    throw new ValidationError('Current and new passwords are required');
  }

  const passwordCheck = validatePassword(newPassword);
  if (!passwordCheck.valid) {
    throw new ValidationError(passwordCheck.error);
  }

  const isValidPassword = await verifyPassword(currentPassword, user.password);
  if (!isValidPassword) {
    await recordAuditEvent({
      action: 'AUTH_PASSWORD_CHANGED',
      actorId: user._id,
      actorRole: user.role,
      targetType: 'user',
      targetId: user._id,
      description: 'Password change failed due to incorrect current password',
      severity: 'medium',
      status: 'failure',
      request,
    });
    throw new ValidationError('Current password is incorrect');
  }

  const hashedNewPassword = await hashPassword(newPassword);
  await User.findByIdAndUpdate(user._id, { password: hashedNewPassword });

  await recordAuditEvent({
    action: 'AUTH_PASSWORD_CHANGED',
    actorId: user._id,
    actorRole: user.role,
    targetType: 'user',
    targetId: user._id,
    description: 'User password changed successfully',
    severity: 'medium',
    status: 'success',
    request,
  });
}
