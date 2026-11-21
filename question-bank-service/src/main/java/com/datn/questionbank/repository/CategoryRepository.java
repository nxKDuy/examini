package com.datn.questionbank.repository;

import com.datn.questionbank.entity.Category;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import java.util.List;
import java.util.UUID;

public interface CategoryRepository extends JpaRepository<Category, UUID> {
    List<Category> findBySubjectId(UUID subjectId);
    @Query("select c from Category c where c.subject.id = :subjectId and (c.ownerUserId is null or c.ownerUserId = :ownerUserId)")
    List<Category> findVisibleBySubject(@Param("subjectId") UUID subjectId, @Param("ownerUserId") UUID ownerUserId);
    List<Category> findByParentId(UUID parentId);
    boolean existsByNameIgnoreCaseAndSubjectId(String name, UUID subjectId);
}
