package com.datn.questionbank.service;

import com.datn.questionbank.dto.CategoryDto;
import com.datn.questionbank.entity.Category;
import com.datn.questionbank.entity.Subject;
import com.datn.questionbank.repository.CategoryRepository;
import com.datn.questionbank.repository.SubjectRepository;
import com.datn.questionbank.security.QuestionActor;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class CategoryService {

    private final CategoryRepository repo;
    private final SubjectRepository subjectRepo;

    public List<CategoryDto.Response> findBySubject(UUID subjectId, QuestionActor actor) {
        getVisibleSubject(subjectId, actor);
        return repo.findVisibleBySubject(subjectId, actor.userId()).stream().map(this::toResponse).toList();
    }

    public CategoryDto.Response findById(UUID id, QuestionActor actor) {
        return toResponse(getVisibleOrThrow(id, actor));
    }

    @Transactional
    public CategoryDto.Response create(CategoryDto.CreateRequest req, QuestionActor actor) {
        Subject subject = getVisibleSubject(req.subjectId(), actor);
        if (!actor.admin() && subject.getOwnerUserId() == null)
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Chỉ được tạo danh mục trong môn học cá nhân");

        Category parent = null;
        if (req.parentCategoryId() != null) {
            parent = getOrThrow(req.parentCategoryId());
        }

        Category c = Category.builder()
                .subject(subject)
                .name(req.name())
                .parent(parent)
                .ownerUserId(actor.admin() ? null : actor.userId())
                .build();
        return toResponse(repo.save(c));
    }

    @Transactional
    public CategoryDto.Response update(UUID id, CategoryDto.CreateRequest req, QuestionActor actor) {
        Category c = getVisibleOrThrow(id, actor);
        if (!actor.admin() && !actor.userId().equals(c.getOwnerUserId()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Chỉ được sửa danh mục cá nhân");
        c.setName(req.name());
        if (req.parentCategoryId() != null) {
            c.setParent(getOrThrow(req.parentCategoryId()));
        }
        return toResponse(repo.save(c));
    }

    @Transactional
    public void delete(UUID id, QuestionActor actor) {
        Category c = getVisibleOrThrow(id, actor);
        if (!actor.admin() && !actor.userId().equals(c.getOwnerUserId()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Chỉ được xóa danh mục cá nhân");
        repo.deleteById(id);
    }

    Category getOrThrow(UUID id) {
        return repo.findById(id).orElseThrow(() -> notFound(id));
    }

    private Subject getVisibleSubject(UUID id, QuestionActor actor) {
        Subject subject = subjectRepo.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Môn học không tồn tại"));
        if (actor.systemAdmin()) return subject;
        if (subject.getOwnerUserId() != null && !subject.getOwnerUserId().equals(actor.userId()))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Môn học không tồn tại");
        return subject;
    }

    private Category getVisibleOrThrow(UUID id, QuestionActor actor) {
        Category category = getOrThrow(id);
        if (actor.systemAdmin()) return category;
        if (category.getOwnerUserId() != null && !category.getOwnerUserId().equals(actor.userId()))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy danh mục: " + id);
        return category;
    }

    private ResponseStatusException notFound(UUID id) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy danh mục: " + id);
    }

    CategoryDto.Response toResponse(Category c) {
        return new CategoryDto.Response(
                c.getId(),
                c.getSubject().getId(),
                c.getSubject().getName(),
                c.getName(),
                c.getParent() != null ? c.getParent().getId() : null
        );
    }
}
