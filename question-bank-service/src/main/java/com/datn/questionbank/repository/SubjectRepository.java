package com.datn.questionbank.repository;

import com.datn.questionbank.entity.Subject;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.UUID;

public interface SubjectRepository extends JpaRepository<Subject, UUID> {
    boolean existsByNameIgnoreCase(String name);
    boolean existsByNameIgnoreCaseAndOwnerUserId(String name, UUID ownerUserId);
    List<Subject> findByOwnerUserIdIsNullOrOwnerUserId(UUID ownerUserId);
}
