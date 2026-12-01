package es.uma.urbanpulse.incidents.repository;

import es.uma.urbanpulse.incidents.entity.Category;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CategoryRepository extends JpaRepository<Category, Long> {

    Optional<Category> findByPublicId(UUID publicId);

    List<Category> findByPublicIdIn(Collection<UUID> publicIds);

    List<Category> findByIsActiveTrueOrderByNameAsc();
}
