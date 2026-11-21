ALTER TABLE subjects ADD COLUMN owner_user_id UUID;
ALTER TABLE categories ADD COLUMN owner_user_id UUID;

CREATE INDEX idx_subjects_owner_user_id ON subjects(owner_user_id);
CREATE INDEX idx_categories_owner_user_id ON categories(owner_user_id);
