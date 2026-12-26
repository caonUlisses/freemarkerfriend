package com.example.demo.web;

import com.example.demo.model.Filter;
import com.example.demo.model.User;
import java.util.List;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;

@Controller
public class UsersController {

  @ModelAttribute("siteName")
  public String siteName() {
    return "FreeMarkerFriend Demo";
  }

  @GetMapping("/users")
  public String list(Model model) {
    List<User> users = userService.findAll();
    model.addAttribute("users", users);
    model.addAttribute("filter", new Filter());
    return "users/list";
  }

  @GetMapping("/users/new")
  public String create(Model model) {
    model.addAttribute("form", new UserForm());
    return "users/form";
  }
}
