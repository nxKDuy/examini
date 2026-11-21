package com.datn.questionbank.controller;

import com.datn.questionbank.dto.CategoryDto;
import com.datn.questionbank.service.CategoryService;
import com.datn.questionbank.security.QuestionActor;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/categories")
@RequiredArgsConstructor
@Tag(name = "Categories", description = "Quản lý danh mục câu hỏi")
public class CategoryController {

    private final CategoryService service;

    @GetMapping
    @Operation(summary = "Lấy danh mục theo môn học")
    public List<CategoryDto.Response> findBySubject(@RequestParam UUID subjectId, jakarta.servlet.http.HttpServletRequest request) {
        return service.findBySubject(subjectId, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }

    @GetMapping("/{id}")
    @Operation(summary = "Chi tiết danh mục")
    public CategoryDto.Response findById(@PathVariable UUID id, jakarta.servlet.http.HttpServletRequest request) {
        return service.findById(id, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Tạo danh mục mới")
    public CategoryDto.Response create(@Valid @RequestBody CategoryDto.CreateRequest req, jakarta.servlet.http.HttpServletRequest request) {
        return service.create(req, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }

    @PutMapping("/{id}")
    @Operation(summary = "Cập nhật danh mục")
    public CategoryDto.Response update(@PathVariable UUID id, @Valid @RequestBody CategoryDto.CreateRequest req, jakarta.servlet.http.HttpServletRequest request) {
        return service.update(id, req, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Xóa danh mục")
    public void delete(@PathVariable UUID id, jakarta.servlet.http.HttpServletRequest request) {
        service.delete(id, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }
}
