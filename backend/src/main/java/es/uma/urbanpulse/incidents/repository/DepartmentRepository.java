package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.entity.Department;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface DepartmentRepository extends JpaRepository<Department, Long> {

    Optional<Department> findByPublicId(UUID publicId);

    List<Department> findByPublicIdIn(Collection<UUID> publicIds);

    List<Department> findByIsActiveTrueOrderByNameAsc();
}
