CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  iqamaNumber TEXT,
  username TEXT,
  fullName TEXT,
  email TEXT,
  jobTitle TEXT,
  phone TEXT,
  role TEXT DEFAULT 'admin',
  branchId TEXT,
  status TEXT DEFAULT 'active',
  password TEXT,
  isTemporaryPassword INTEGER DEFAULT 1,
  avatarUrl TEXT,
  createdAt TEXT,
  updatedAt TEXT
);

INSERT OR IGNORE INTO users (
  id,
  iqamaNumber,
  username,
  fullName,
  email,
  jobTitle,
  phone,
  role,
  status,
  password,
  isTemporaryPassword,
  createdAt,
  updatedAt
) VALUES (
  'usr-admin-1000000001',
  '1000000001',
  '1000000001',
  'مدير النظام',
  'admin@durrat-al-safeer.sa',
  'مدير النظام',
  '',
  'admin',
  'active',
  'Password@123',
  1,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
);
