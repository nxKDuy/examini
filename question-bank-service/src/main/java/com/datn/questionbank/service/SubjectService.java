package com.datn.questionbank.service;

import com.datn.questionbank.dto.SubjectDto;
import com.datn.questionbank.entity.Subject;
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
public class SubjectService {

    private final SubjectRepository repo;

    public List<SubjectDto.Response> findAll(QuestionActor actor) {
        if (actor.systemAdmin()) return repo.findAll().stream().map(this::toResponse).toList();
        return repo.findByOwnerUserIdIsNullOrOwnerUserId(actor.userId()).stream().map(this::toResponse).toList();
    }

    public SubjectDto.Response findById(UUID id, QuestionActor actor) {
        return toResponse(getVisibleOrThrow(id, actor));
    }

    @Transactional
    public SubjectDto.Response create(SubjectDto.CreateRequest req, QuestionActor actor) {
        if (!actor.admin() && !actor.author()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Chỉ giáo viên hoặc ADMIN được tạo môn học");
        if (actor.admin() ? repo.existsByNameIgnoreCase(req.name()) : repo.existsByNameIgnoreCaseAndOwnerUserId(req.name(), actor.userId())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Môn học '" + req.name() + "' đã tồn tại");
        }
        Subject s = Subject.builder().name(req.name()).description(req.description())
                .ownerUserId(actor.admin() ? null : actor.userId()).build();
        return toResponse(repo.save(s));
    }

    @Transactional
    public SubjectDto.Response update(UUID id, SubjectDto.CreateRequest req, QuestionActor actor) {
        Subject s = getVisibleOrThrow(id, actor);
        if (!actor.admin() && !actor.userId().equals(s.getOwnerUserId()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Chỉ được sửa môn học cá nhân");
        s.setName(req.name());
        s.setDescription(req.description());
        return toResponse(repo.save(s));
    }

    @Transactional
    public void delete(UUID id, QuestionActor actor) {
        Subject s = getVisibleOrThrow(id, actor);
        if (!actor.admin() && !actor.userId().equals(s.getOwnerUserId()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Chỉ được xóa môn học cá nhân");
        repo.deleteById(id);
    }

    private Subject getOrThrow(UUID id) {
        return repo.findById(id).orElseThrow(() -> notFound(id));
    }

    private Subject getVisibleOrThrow(UUID id, QuestionActor actor) {
        Subject subject = getOrThrow(id);
        if (actor.systemAdmin()) return subject;
        if (subject.getOwnerUserId() != null && !subject.getOwnerUserId().equals(actor.userId()))
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy môn học: " + id);
        return subject;
    }

    private ResponseStatusException notFound(UUID id) {
        return new ResponseStatusException(HttpStatus.NOT_FOUND, "Không tìm thấy môn học: " + id);
    }

    private SubjectDto.Response toResponse(Subject s) {
        return new SubjectDto.Response(s.getId(), s.getName(), s.getDescription());
    }
}
