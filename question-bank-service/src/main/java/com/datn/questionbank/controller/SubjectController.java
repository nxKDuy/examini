package com.datn.questionbank.controller;

import com.datn.questionbank.dto.SubjectDto;
import com.datn.questionbank.service.SubjectService;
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
@RequestMapping("/subjects")
@RequiredArgsConstructor
@Tag(name = "Subjects", description = "Quản lý môn học")
public class SubjectController {

    private final SubjectService service;

    @GetMapping
    @Operation(summary = "Lấy danh sách tất cả môn học")
    public List<SubjectDto.Response> findAll(jakarta.servlet.http.HttpServletRequest request) {
        return service.findAll((QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }

    @GetMapping("/{id}")
    @Operation(summary = "Lấy chi tiết môn học")
    public SubjectDto.Response findById(@PathVariable UUID id, jakarta.servlet.http.HttpServletRequest request) {
        return service.findById(id, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Operation(summary = "Tạo môn học mới")
    public SubjectDto.Response create(@Valid @RequestBody SubjectDto.CreateRequest req, jakarta.servlet.http.HttpServletRequest request) {
        return service.create(req, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }

    @PutMapping("/{id}")
    @Operation(summary = "Cập nhật môn học")
    public SubjectDto.Response update(@PathVariable UUID id, @Valid @RequestBody SubjectDto.CreateRequest req, jakarta.servlet.http.HttpServletRequest request) {
        return service.update(id, req, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Operation(summary = "Xóa môn học")
    public void delete(@PathVariable UUID id, jakarta.servlet.http.HttpServletRequest request) {
        service.delete(id, (QuestionActor) request.getAttribute(QuestionActor.class.getName()));
    }
}
